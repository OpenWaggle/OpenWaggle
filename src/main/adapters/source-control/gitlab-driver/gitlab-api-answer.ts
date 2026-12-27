import { type GitlabCallContext, gitlabFailure } from './gitlab-api-failure'
import { gitlabMessages, gitlabText, validationText } from './gitlab-api-text'

/* What `glab api --include` printed: the status line, the headers, the body. */

const STATUS_LINE = /^HTTP\/[\d.]+ (\d{3})[^\n]*\r?\n/u
const HEADERS_END = /\r?\n\r?\n/u

export interface HttpAnswer {
  readonly status: number
  readonly headers: ReadonlyMap<string, string>
  readonly body: string
}

/** The status, headers and body of `--include` output, or null when glab printed no answer. */
export function parseIncluded(stdout: string) {
  const status = STATUS_LINE.exec(stdout)
  if (status === null) return null
  const rest = stdout.slice(status[0].length)
  const end = HEADERS_END.exec(rest)
  const headerText = end === null ? rest : rest.slice(0, end.index)
  const headers = new Map<string, string>()
  for (const line of headerText.split(/\r?\n/u)) {
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
  }
  const answer: HttpAnswer = {
    status: Number(status[1]),
    headers,
    body: end === null ? '' : rest.slice(end.index + end[0].length),
  }
  return answer
}

export function parseJson(text: string) {
  try {
    const parsed: unknown = JSON.parse(text)
    return { ok: true as const, value: parsed }
  } catch {
    return { ok: false as const }
  }
}

/** GitLab's own sentence in an error body: `{"message": …}` or `{"error": …}`. */
export function messageOf(body: string) {
  const parsed = parseJson(body)
  if (!parsed.ok || typeof parsed.value !== 'object' || parsed.value === null) return null
  const said = 'message' in parsed.value ? parsed.value.message : null
  const error = 'error' in parsed.value ? parsed.value.error : null
  const value = said ?? error
  if (typeof value === 'string') return gitlabText(value) === '' ? null : gitlabText(value)
  return validationText(value)
}

export function nonEmpty(value: string | undefined) {
  return value === undefined || value === '' ? null : value
}

export function headerNumber(headers: ReadonlyMap<string, string>, name: string) {
  const value = headers.get(name)
  if (value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export const GraphqlEnvelope = {
  errorsOf(value: unknown) {
    if (typeof value !== 'object' || value === null || !('errors' in value)) return []
    const { errors } = value
    if (!Array.isArray(errors)) return []
    return gitlabMessages(
      errors.map((entry: unknown) =>
        typeof entry === 'object' && entry !== null && 'message' in entry
          ? String(entry.message)
          : 'GitLab reported an error.',
      ),
    )
  },
  dataOf(value: unknown) {
    return typeof value === 'object' && value !== null && 'data' in value ? value.data : null
  },
  /**
   * The fields, as `Type.field`, that a schema error says the host does not have. GitLab names
   * them in `extensions` (`code: "undefinedField"`, `typeName`, `fieldName`) and in the message,
   * "Field 'squashReadOnly' doesn't exist on type 'MergeRequest' (Did you mean …?)".
   */
  missingFieldsOf(value: unknown) {
    if (typeof value !== 'object' || value === null || !('errors' in value)) return []
    const { errors } = value
    if (!Array.isArray(errors)) return []
    return errors.flatMap((entry: unknown) => {
      const field = missingFieldOf(entry)
      return field === null ? [] : [field]
    })
  },
}

const MISSING_FIELD = /^Field '(?<field>\w+)' doesn't exist on type '(?<type>\w+)'/u

/** The field `extensions` names: `{ code: "undefinedField", typeName, fieldName }`. */
function fieldOfExtensions(extensions: unknown) {
  if (typeof extensions !== 'object' || extensions === null) return null
  const code = 'code' in extensions ? extensions.code : null
  const type = 'typeName' in extensions ? extensions.typeName : null
  const field = 'fieldName' in extensions ? extensions.fieldName : null
  return code === 'undefinedField' && typeof type === 'string' && typeof field === 'string'
    ? `${type}.${field}`
    : null
}

function fieldOfMessage(message: unknown) {
  const named = typeof message === 'string' ? MISSING_FIELD.exec(message) : null
  const { type, field } = named?.groups ?? {}
  return type === undefined || field === undefined ? null : `${type}.${field}`
}

function missingFieldOf(entry: unknown) {
  if (typeof entry !== 'object' || entry === null) return null
  return (
    fieldOfExtensions('extensions' in entry ? entry.extensions : null) ??
    fieldOfMessage('message' in entry ? entry.message : null)
  )
}

/** GitLab's sentence for a resource the account cannot see, or that does not exist. */
const NOT_VISIBLE = /does not exist or you don't have permission/iu

export function graphqlFailure(messages: readonly string[], context: GitlabCallContext) {
  const said = messages.join(' ')
  if (NOT_VISIBLE.test(said)) {
    return gitlabFailure(context.write ? 'forbidden' : 'not-found', said)
  }
  return gitlabFailure(
    context.write ? 'rejected' : 'unknown',
    `GitLab at ${context.host} refused the query: ${said}`,
  )
}
