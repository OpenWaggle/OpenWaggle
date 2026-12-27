import { type DecodingSchema, safeDecodeUnknown } from '@shared/schema'
import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { JsonValue } from '@shared/types/json'
import {
  GraphqlEnvelope,
  graphqlFailure,
  headerNumber,
  type HttpAnswer,
  messageOf,
  nonEmpty,
  parseIncluded,
  parseJson,
} from './gitlab-api-answer'
import {
  createHostFields,
  type HostFields,
  isLaterField,
  LATER_FIELD_COUNT,
  type LaterField,
  olderThanFloor,
} from './gitlab-api-fields'
import { VIEWER_DOCUMENT, writeUnauthorized } from './gitlab-api-refusal'
import {
  type GitlabCallContext,
  gitlabStatusFailure,
  glabMissing,
  glabRunFailure,
  unreadableAnswer,
} from './gitlab-api-failure'

/*
 * One `glab api` process per call, REST v4 or GraphQL (ADR 0098). The driver passes the whole
 * argument list to the Host's runner, which runs glab with the source-control CLI environment:
 * GitLab token variables stripped, so the sign-in is glab's own for `--hostname`. `--include`
 * puts the status line and headers before the body, which is how a refusal shows its status and
 * a page its `X-Next-Page`. A body goes on standard input (`--input -`), never on the command line.
 */

export interface GlabRunResult {
  readonly stdout: string
  readonly stderr: string
  readonly code: number
  /** True when glab is not installed. */
  readonly missing: boolean
}

/** The Host's glab runner: never throws, 60 s timeout, source-control CLI environment. */
export type GlabRun = (
  args: readonly string[],
  options?: { readonly input?: string; readonly cwd?: string },
) => Promise<GlabRunResult>

export type GitlabMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

export type GitlabQueryValue = string | number | boolean | readonly string[]

export interface GitlabRestCall {
  readonly method?: GitlabMethod
  /** The REST path under `/api/v4`, its segments already encoded. */
  readonly path: string
  readonly query?: Readonly<Record<string, GitlabQueryValue | undefined>>
  readonly body?: JsonValue
}

/** A successful answer: its value, and the page after it when GitLab says there is one. */
export interface GitlabAnswer<T> {
  readonly ok: true
  readonly value: T
  /** `X-Next-Page`, the REST offset page after this one; null on the last page. */
  readonly nextPage: string | null
  /** `X-Total`, when GitLab counted. */
  readonly total: number | null
}

export type GitlabResult<T> = GitlabAnswer<T> | ChangeRequestFailure

export interface GraphqlCall<A> {
  /**
   * The document, or for a query that names a field GitLab added after 16.3, the document
   * without the later fields this host lacks (`gitlab-api-fields.ts`).
   */
  readonly query: string | ((lacking: ReadonlySet<LaterField>) => string)
  readonly variables: Readonly<Record<string, JsonValue>>
  readonly schema: DecodingSchema<A>
}

/** The calls of one host. */
export interface GitlabApi {
  readonly host: string
  readonly rest: <A>(call: GitlabRestCall, schema: DecodingSchema<A>) => Promise<GitlabResult<A>>
  /** A REST call whose body is plain text, such as a job log or a raw file. */
  readonly restText: (call: GitlabRestCall) => Promise<GitlabResult<string>>
  /** A GraphQL query or mutation; any entry in `errors` fails it. */
  readonly graphql: <A>(call: GraphqlCall<A>, write?: boolean) => Promise<GitlabResult<A>>
  /** Whether this host already said it lacks a field GitLab added after 16.3. */
  readonly lacks: (field: LaterField) => boolean
}

const HTTP_ERROR_FLOOR = 400
const HTTP_UNAUTHORIZED = 401
const CONTENT_TYPE_JSON = 'Content-Type: application/json'

/** A project's REST id: its whole path, nested groups included, as one encoded segment. */
export function projectSegment(repository: {
  readonly owner: string
  readonly repository: string
}) {
  return `projects/${encodeURIComponent(`${repository.owner}/${repository.repository}`)}`
}

/** The path of one merge request. */
export function mergeRequestPath(
  repository: { readonly owner: string; readonly repository: string },
  iid: number,
) {
  return `${projectSegment(repository)}/merge_requests/${iid}`
}

function queryString(query: GitlabRestCall['query']) {
  const parts: string[] = []
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue
    if (typeof value === 'object') {
      for (const item of value) {
        parts.push(`${encodeURIComponent(`${key}[]`)}=${encodeURIComponent(item)}`)
      }
      continue
    }
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
  }
  return parts.length === 0 ? '' : `?${parts.join('&')}`
}

/** The argument list of one REST call. */
export function restArgs(host: string, call: GitlabRestCall) {
  const args = [
    'api',
    '--hostname',
    host,
    '--include',
    '--method',
    call.method ?? 'GET',
    `${call.path}${queryString(call.query)}`,
  ]
  if (call.body !== undefined) args.push('--input', '-', '--header', CONTENT_TYPE_JSON)
  return args
}

/** The argument list of one GraphQL call; the document and variables go on standard input. */
export function graphqlArgs(host: string) {
  return [
    'api',
    '--hostname',
    host,
    '--include',
    '--method',
    'POST',
    'graphql',
    '--input',
    '-',
    '--header',
    CONTENT_TYPE_JSON,
  ]
}

/** Every page of a REST list, up to `maxPages`; `complete` is false when GitLab held more. */
export async function restPages<A>(
  api: GitlabApi,
  call: GitlabRestCall,
  schema: DecodingSchema<readonly A[]>,
  maxPages: number,
) {
  const items: A[] = []
  let page: string | null = '1'
  for (let read = 0; read < maxPages && page !== null; read += 1) {
    const answer: GitlabResult<readonly A[]> = await api.rest(
      { ...call, query: { ...call.query, page } },
      schema,
    )
    if (!answer.ok) return answer
    items.push(...answer.value)
    page = answer.nextPage
  }
  return { ok: true as const, items, complete: page === null }
}

export function createGitlabApi(
  glab: GlabRun,
  host: string,
  now: () => number = Date.now,
  hostFields: HostFields = createHostFields(),
) {
  const hostKey = host.toLowerCase()
  async function exchange(args: readonly string[], input: string | undefined, write: boolean) {
    const context: GitlabCallContext = { host, write, now: now() }
    const ran = await glab(args, input === undefined ? {} : { input })
    if (ran.missing) return { ok: false as const, failure: glabMissing(host), context }
    const answer = parseIncluded(ran.stdout)
    if (answer === null) {
      const failure =
        ran.code === 0 ? unreadableAnswer(context, 'a call') : glabRunFailure(ran.stderr, context)
      return { ok: false as const, failure, context }
    }
    if (answer.status === HTTP_UNAUTHORIZED && write) {
      const said = messageOf(answer.body) ?? `GitLab at ${host} answered ${answer.status}.`
      const failure = await writeUnauthorized(host, said, () =>
        glab(graphqlArgs(host), { input: VIEWER_DOCUMENT }),
      )
      return { ok: false as const, failure, context }
    }
    if (answer.status >= HTTP_ERROR_FLOOR) {
      const failure = gitlabStatusFailure(
        answer.status,
        messageOf(answer.body),
        answer.headers,
        context,
      )
      return { ok: false as const, failure, context }
    }
    return { ok: true as const, answer, context }
  }

  function answered<T>(answer: HttpAnswer, value: T) {
    const result: GitlabAnswer<T> = {
      ok: true,
      value,
      nextPage: nonEmpty(answer.headers.get('x-next-page')),
      total: headerNumber(answer.headers, 'x-total'),
    }
    return result
  }

  function decoded<A>(
    answer: HttpAnswer,
    schema: DecodingSchema<A>,
    context: GitlabCallContext,
    what: string,
  ) {
    if (answer.body.trim() === '') {
      const empty = safeDecodeUnknown(schema, null)
      return empty.success ? answered(answer, empty.data) : unreadableAnswer(context, what)
    }
    const parsed = parseJson(answer.body)
    if (!parsed.ok) return unreadableAnswer(context, what)
    const value = safeDecodeUnknown(schema, parsed.value)
    return value.success ? answered(answer, value.data) : unreadableAnswer(context, what)
  }

  const api: GitlabApi = {
    host,
    lacks: (field) => hostFields.get(hostKey)?.has(field) === true,
    async rest(call, schema) {
      const method = call.method ?? 'GET'
      const ran = await exchange(
        restArgs(host, call),
        call.body === undefined ? undefined : JSON.stringify(call.body),
        method !== 'GET',
      )
      if (!ran.ok) return ran.failure
      return decoded(ran.answer, schema, ran.context, `${method} ${call.path}`)
    },
    async restText(call) {
      const ran = await exchange(restArgs(host, call), undefined, (call.method ?? 'GET') !== 'GET')
      return ran.ok ? answered(ran.answer, ran.answer.body) : ran.failure
    },
    async graphql(call, write = false) {
      const { query } = call
      // A schema error changes nothing, so a read asks again once per later field it learns of.
      for (let pass = 0; ; pass += 1) {
        const lacking = hostFields.get(hostKey) ?? new Set<LaterField>()
        const ran = await exchange(
          graphqlArgs(host),
          JSON.stringify({
            query: typeof query === 'string' ? query : query(lacking),
            variables: call.variables,
          }),
          write,
        )
        if (!ran.ok) return ran.failure
        const parsed = parseJson(ran.answer.body)
        if (!parsed.ok) return unreadableAnswer(ran.context, 'a GraphQL query')
        const missing = GraphqlEnvelope.missingFieldsOf(parsed.value)
        if (missing.length > 0) {
          const later = missing.filter(isLaterField).filter((field) => !lacking.has(field))
          const again = !write && typeof query !== 'string' && later.length === missing.length
          if (!again || pass >= LATER_FIELD_COUNT) return olderThanFloor(host, missing[0] ?? '')
          hostFields.set(hostKey, new Set([...lacking, ...later]))
          continue
        }
        const errors = GraphqlEnvelope.errorsOf(parsed.value)
        if (errors.length > 0) return graphqlFailure(errors, ran.context)
        const value = safeDecodeUnknown(call.schema, GraphqlEnvelope.dataOf(parsed.value))
        return value.success
          ? answered(ran.answer, value.data)
          : unreadableAnswer(ran.context, 'a GraphQL query')
      }
    },
  }
  return api
}
