/**
 * The pin lines of DEPENDENCIES.md. A pin that is not npm's `latest` release, or that something
 * holds where it is, has one line there:
 *
 *   - `name@version`. Held: why it stays. Unblocked by: what lets it move.
 *
 * A GitHub commit pin's line names its whole spec: `name@github:<owner>/<repo>#<sha>`.
 */

export const DEPENDENCIES_FILE = 'DEPENDENCIES.md'

/** A list item that starts with a code span: a pin line, well formed or not. */
const PIN_ITEM = '- `'
const PIN_LINE = /^- `(?<spec>[^`]+)`\. Held: (?<held>.+?)\. Unblocked by: (?<unblockedBy>.+?)\.?$/u
const LINE_FORMAT = '- `name@version`. Held: <why>. Unblocked by: <what>.'

export interface DependencyLine {
  readonly package: string
  readonly pin: string
  readonly held: string
  readonly unblockedBy: string
  /** The 1-based line in DEPENDENCIES.md. */
  readonly line: number
}

export type LineFindingKind = 'bad-line' | 'duplicate-line'

export interface LineFinding {
  readonly line: number
  readonly kind: LineFindingKind
  readonly message: string
}

export function code(text: string) {
  return `\`${text}\``
}

/** `name@version` split at the last `@` that is not the scope's. */
function splitSpec(spec: string) {
  const at = spec.lastIndexOf('@')
  if (at <= 0) return undefined
  const name = spec.slice(0, at)
  const pin = spec.slice(at + 1)
  return name && pin ? { name, pin } : undefined
}

function parseLine(text: string, line: number) {
  const groups = PIN_LINE.exec(text)?.groups
  const spec = splitSpec(groups?.spec ?? '')
  const held = groups?.held?.trim() ?? ''
  const unblockedBy = groups?.unblockedBy?.trim() ?? ''
  if (spec === undefined || !held || !unblockedBy) {
    const result: DependencyLine | LineFinding = {
      line,
      kind: 'bad-line',
      message: `a pin line reads ${code(LINE_FORMAT)}`,
    }
    return result
  }
  const result: DependencyLine | LineFinding = {
    package: spec.name,
    pin: spec.pin,
    held,
    unblockedBy,
    line,
  }
  return result
}

/** Every pin line of DEPENDENCIES.md, and what is wrong with them. */
export function parseDependencyLines(markdown: string) {
  const lines: DependencyLine[] = []
  const findings: LineFinding[] = []
  const seen = new Map<string, number>()
  for (const [index, text] of markdown.split('\n').entries()) {
    if (!text.startsWith(PIN_ITEM)) continue
    const parsed = parseLine(text.trimEnd(), index + 1)
    if (!('package' in parsed)) {
      findings.push(parsed)
      continue
    }
    const key = `${parsed.package}@${parsed.pin}`
    const first = seen.get(key)
    if (first === undefined) {
      seen.set(key, parsed.line)
      lines.push(parsed)
      continue
    }
    findings.push({
      line: parsed.line,
      kind: 'duplicate-line',
      message: `${code(key)} already has a line on line ${first}`,
    })
  }
  return { lines, findings }
}
