/**
 * Budgets, caps and ratchets that may only tighten (`budget`), and lists that may only shrink
 * (`only-shrinks`). A raised output-token, first-turn prefix or memory budget, a lowered
 * coverage threshold, or a new entry in an exemption list blocks with no way out but getting under
 * the limit: none of these files takes a reason in place of the fix. The Performance Gate's files
 * (`PERF_GATE_FILES`) are the exception, judged on the pull request by the Performance Gate: the
 * bundle sizes live there, not as constants in scripts/ (.agents/memory/performance.md).
 */
import type { Finding, FindingKind } from './findings'

/**
 * Files the Performance Gate owns instead (.github/workflows/perf-gate.yml): the budgets file follows
 * the measurement, so a value may go up with the code, and the timing thresholds may be retuned
 * from new noise runs. The gate compares both with main's on the pull request: a raised budget
 * fails until a maintainer adds its label, which a local check cannot see, and a loosened threshold
 * is named in the report (timings are reported only). None of `BUDGETS` may match them, or a raise
 * would fail here with no way to accept it (scripts/no-cheating/__tests__).
 */
export const PERF_GATE_FILES: readonly string[] = [
  'performance/perf-budgets.json',
  'performance/perf-gate/thresholds.json',
]

type Direction = 'higher' | 'lower'

interface Budget {
  readonly name: string
  readonly files: RegExp
  /** The numeric keys that are budgets; JSON keys are dotted paths. */
  readonly keys: RegExp
  /** Which way a change checks less. */
  readonly looser: Direction
}

interface ShrinkingList {
  readonly name: string
  readonly files: RegExp
  /** For TypeScript files: the declaration whose string literals are the list. */
  readonly declaration?: string
}

export const BUDGETS: readonly Budget[] = [
  {
    name: 'check output budget',
    files: /^scripts\/check\/output-budget\.json$/u,
    keys: /./u,
    looser: 'higher',
  },
  {
    name: 'first-turn prefix budget',
    files: /^scripts\/perf\/first-turn-prefix\/first-turn-prefix-budget\.ts$/u,
    keys: /^[a-z]+$/u,
    looser: 'higher',
  },
  {
    name: 'token cap',
    files: /^scripts\/standards\/[\w-]+\.ts$/u,
    keys: /_CAP$/u,
    looser: 'higher',
  },
  {
    name: 'coverage threshold',
    files: /^vitest(?:\.[\w-]+)?\.config\.m?ts$/u,
    keys: /^(?:lines|functions|statements|branches)$/u,
    looser: 'lower',
  },
  {
    name: 'syntax performance budget',
    files: /^performance\/syntax-budgets\/[\w-]+\.json$/u,
    keys: /BudgetsMs\./u,
    looser: 'higher',
  },
]

export const SHRINKING_LISTS: readonly ShrinkingList[] = [
  {
    name: 'design token exemptions',
    files: /^scripts\/renderer-design-token-exemptions\.json$/u,
  },
  {
    name: 'main files waiting for Effect platform services',
    files: /^scripts\/main-node-builtin-pending\.json$/u,
  },
  {
    name: 'renderer test type exemptions',
    files: /^scripts\/renderer-test-type-exemptions\.json$/u,
  },
  {
    name: 'legacy shared ADR numbers',
    files: /^scripts\/standards\/adr-numbering\.ts$/u,
    declaration: 'LEGACY_SHARED_ADR_NUMBERS',
  },
  {
    name: 'files over the size limits',
    files: /^oxlint\.config\.mts$/u,
    declaration: 'OVERSIZED_FILES',
  },
]

const TS_NUMBER =
  /(?<key>[A-Za-z_$][\w$]*)\s*[:=]\s*(?<value>\d[\d_]*(?:\.\d+)?)(?:\s*\*\s*(?<factor>\d[\d_]*))?/gu
/** Grown list entries named in one finding. */
const SHOWN_ENTRIES = 3
const LIST_END = /^\]/mu
const STRING_LITERAL = /'(?<value>[^'\n]+)'|"(?<double>[^"\n]+)"/gu

/** Numeric leaves by key; a repeated key gets `#n` so each occurrence compares with its own. */
function numericEntries(file: string, text: string) {
  const entries = new Map<string, number>()
  if (file.endsWith('.json')) {
    const visit = (prefix: string, value: unknown) => {
      if (typeof value === 'number') entries.set(prefix, value)
      if (value === null || typeof value !== 'object') return
      for (const [key, child] of Object.entries(value)) {
        visit(prefix === '' ? key : `${prefix}.${key}`, child)
      }
    }
    visit('', parseJson(text))
    return entries
  }
  const seen = new Map<string, number>()
  for (const match of text.matchAll(TS_NUMBER)) {
    const key = match.groups?.key ?? ''
    const count = (seen.get(key) ?? 0) + 1
    seen.set(key, count)
    const value = Number((match.groups?.value ?? '').replaceAll('_', ''))
    const factor = Number((match.groups?.factor ?? '1').replaceAll('_', ''))
    entries.set(count === 1 ? key : `${key}#${count}`, value * factor)
  }
  return entries
}

function parseJson(text: string) {
  try {
    const result: unknown = JSON.parse(text)
    return result
  } catch {
    return undefined
  }
}

/**
 * A list's entries: JSON leaves as `path=value` (counts as numbers), TS string literals. Undefined
 * when the file does not declare the list: a list new since the base is left to review, like a
 * new file.
 */
function listEntries(list: ShrinkingList, text: string) {
  const entries = new Map<string, number>()
  if (list.declaration !== undefined) {
    // The declaration itself (`NAME =` or `NAME:`), not a mention of it in a comment.
    const start = text.search(new RegExp(String.raw`\b${list.declaration}\s*[:=]`, 'u'))
    if (start < 0) return undefined
    // The list ends at the first line that starts with its closing bracket.
    const end = text.slice(start).search(LIST_END)
    for (const match of text
      .slice(start, end < 0 ? undefined : start + end)
      .matchAll(STRING_LITERAL)) {
      entries.set(match.groups?.value ?? match.groups?.double ?? '', 1)
    }
    const map: Map<string, number> | undefined = entries
    return map
  }
  const visit = (prefix: string, value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) visit(`${prefix}[${JSON.stringify(item)}]`, undefined)
      return
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) visit(`${prefix}/${key}`, child)
      return
    }
    entries.set(prefix, typeof value === 'number' ? value : 1)
  }
  visit('', parseJson(text))
  const map: Map<string, number> | undefined = entries
  return map
}

function finding(file: string, id: FindingKind, message: string) {
  const result: Finding = { file, id, message }
  return result
}

function budgetFindings(file: string, before: string, after: string) {
  const result: Finding[] = BUDGETS.filter((budget) => budget.files.test(file)).flatMap(
    (budget) => {
      const old = numericEntries(file, before)
      return [...numericEntries(file, after)].flatMap(([key, value]) => {
        const previous = old.get(key)
        if (!budget.keys.test(key) || previous === undefined || previous === value) return []
        const looser = budget.looser === 'higher' ? value > previous : value < previous
        return looser
          ? [
              finding(
                file,
                'budget',
                `${budget.name} ${key} moved from ${previous} to ${value}; get under it instead`,
              ),
            ]
          : []
      })
    },
  )
  return result
}

function listFindings(file: string, before: string, after: string) {
  const result: Finding[] = SHRINKING_LISTS.filter((list) => list.files.test(file)).flatMap(
    (list) => {
      const old = listEntries(list, before)
      if (old === undefined) return []
      const grown = [...(listEntries(list, after) ?? [])]
        .filter(([key, value]) => value > (old.get(key) ?? 0))
        .map(([key]) => key)
      if (grown.length === 0) return []
      const shown = grown.slice(0, SHOWN_ENTRIES).join(', ')
      const more = grown.length > SHOWN_ENTRIES ? ` and ${grown.length - SHOWN_ENTRIES} more` : ''
      return [
        finding(
          file,
          'only-shrinks',
          `${list.name} only shrink; new ${shown}${more}; fix the code instead`,
        ),
      ]
    },
  )
  return result
}

/** Raised budgets and grown lists in one changed file; a new or deleted file is left to review. */
export function ratchetFindings(
  file: string,
  before: string | undefined,
  after: string | undefined,
) {
  if (before === undefined || after === undefined) {
    const finding: Finding[] = []
    return finding
  }
  const finding: Finding[] = [
    ...budgetFindings(file, before, after),
    ...listFindings(file, before, after),
  ]
  return finding
}
