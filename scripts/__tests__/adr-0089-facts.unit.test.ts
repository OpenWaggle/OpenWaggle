import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { NODE_BUILTIN_OWNERS } from '../oxlint/rules/main-node-builtins.ts'

/** Facts ADR 0089 states about the code, checked against the code so they cannot drift. */
const ROOT = path.resolve(import.meta.dirname, '..', '..')
const ADR = readFileSync(
  path.join(
    ROOT,
    'docs/adr/0089-the-main-process-runs-on-effect-platform-services-and-picks-its-runtime-at-the-composition-root.md',
  ),
  'utf8',
)
/**
 * ADRs after 0089 that grow the same budgets, in order: a budget 0089 raised and a later ADR raised
 * again starts that ADR's growth from 0089's value, and the last growth is the budget's value.
 */
const LATER_ADRS = ['docs/adr/0090-the-session-host-runs-without-electron.md'].map((file) =>
  readFileSync(path.join(ROOT, file), 'utf8'),
)
/**
 * Budget changes after those ADRs that no ADR states, in order: moving packages into lazy modules
 * lowers the startup budgets and raises the lazy modules' one. A budget changed here starts from the
 * value the ADRs left it at, and the last change is the budget's value.
 */
const STARTUP_ENTRIES = ['gui', 'session-host', 'hive', 'run', 'mcp']
const LATER_CHANGES: readonly { name: string; from: number; to: number }[] = [
  // plist and JSZip move into lazy modules (scripts/vite/file-format-lazy-modules.ts).
  ...STARTUP_ENTRIES.map((entry) => ({
    name: `main.startup.${entry}.bytes`,
    from: 10_223_616,
    to: 9_961_472,
  })),
  { name: 'main.startup.modules', from: 5_360, to: 5_264 },
  { name: 'main.lazy-modules.bytes', from: 10_747_904, to: 11_010_048 },
  // remark's Markdown parser and yauzl move into lazy modules (the same file).
  ...STARTUP_ENTRIES.map((entry) => ({
    name: `main.startup.${entry}.bytes`,
    from: 9_961_472,
    to: 9_830_400,
  })),
  { name: 'main.startup.modules', from: 5_264, to: 5_200 },
  { name: 'main.lazy-modules.bytes', from: 11_010_048, to: 11_206_656 },
]
/**
 * ADRs that change the same budgets after those changes, in order: a budget one changes starts from
 * the value the changes left it at, and the last change is the budget's value.
 */
const ADRS_AFTER_CHANGES = [
  'docs/adr/0094-the-session-host-runs-a-headless-browser-it-downloads-once.md',
  'docs/adr/0096-extensions-are-installed-from-npm-git-a-zip-or-a-folder-and-trusted-by-installing.md',
  'docs/adr/0060-automatic-worktree-removal-counts-from-archive.md',
  'docs/adr/0095-a-standalone-linux-host-installs-from-a-verified-tarball.md',
  'docs/adr/0097-memory-providers-register-through-the-extension-sdk-and-run-together.md',
].map((file) => readFileSync(path.join(ROOT, file), 'utf8'))
const SYNC_HOOKS = 'src/main/adapters/pi-sync-hooks/'

function syncHookFunctions() {
  const source = readFileSync(path.join(ROOT, SYNC_HOOKS, 'synchronous-files.ts'), 'utf8')
  return [...source.matchAll(/^export function (\w+)/gmu)].map((match) => match[1])
}

/** The ADR's allow-list entry for `owner`: its line and the indented lines under it. */
function adrEntry(owner: string) {
  const start = ADR.indexOf(`  - **\`${owner}\`**`)
  const next = ADR.indexOf('\n  - **', start + 1)
  return ADR.slice(start, next === -1 ? undefined : next)
}

const budgets: unknown = JSON.parse(
  readFileSync(path.join(ROOT, 'performance/perf-budgets.json'), 'utf8'),
)

/** A budget's value and quantum, read without trusting the file's shape. */
function budget(metric: string) {
  if (typeof budgets !== 'object' || budgets === null || !('metrics' in budgets)) return null
  const { metrics } = budgets
  if (typeof metrics !== 'object' || metrics === null) return null
  const entry: unknown = Reflect.get(metrics, metric)
  if (typeof entry !== 'object' || entry === null) return null
  return { value: Reflect.get(entry, 'value'), quantum: Reflect.get(entry, 'quantum') }
}
/** A budget change: `from … to … (+n × quantum)`, or `(−n × quantum)` for one that shrank. */
const BUDGET_GROWTH =
  /`(main\.[\w.<>-]+)`[^`]*? from ([\d,]+) to ([\d,]+) \(([+−])(\d+) × ([\d,]+)\)/gu

function number(text: string) {
  return Number(text.replaceAll(',', ''))
}

/** The budget growths an ADR's "The main bundle's budgets" line states, each per entry. */
function budgetGrowths(adr: string) {
  const line = adr.split('\n').find((text) => text.startsWith("- The main bundle's budgets"))
  const growths = [...(line ?? '').matchAll(BUDGET_GROWTH)]
  // The startup bytes line names its entries in parentheses: each has its own budget.
  const entries = /\(([a-z-]+(?:, [a-z-]+)+)\)/u.exec(line ?? '')?.[1]?.split(', ') ?? []
  return {
    metrics: growths.map((growth) => growth[1]),
    entries,
    growths: growths.flatMap(
      ([, metric = '', from = '', to = '', sign = '', count = '', quantum = '']) =>
        (metric.includes('<entry>')
          ? entries.map((entry) => metric.replace('<entry>', entry))
          : [metric]
        ).map((name) => ({
          name,
          from: number(from),
          to: number(to),
          count: sign === '−' ? -number(count) : number(count),
          quantum: number(quantum),
        })),
    ),
  }
}

/**
 * The value a budget has after the ADRs after the changes, from the one at `index` on: where a still
 * later one changes it from, else its budget now.
 */
function valueAfterLastAdrs(name: string, index = -1) {
  const [next] = ADRS_AFTER_CHANGES.slice(index + 1)
    .flatMap((adr) => budgetGrowths(adr).growths)
    .filter((growth) => growth.name === name)
  return next === undefined ? budget(name) : { value: next.from, quantum: next.quantum }
}

/** The value a budget has after the ADRs: where a later change moves it from, else after those. */
function valueAfterAdrs(name: string) {
  const change = LATER_CHANGES.find((candidate) => candidate.name === name)
  const after = valueAfterLastAdrs(name)
  return change === undefined || after === null
    ? after
    : { value: change.from, quantum: after.quantum }
}

/** The value a budget has after ADR 0089: where a later ADR grows it from, else after the ADRs. */
function valueAfter(name: string) {
  const later = LATER_ADRS.flatMap((adr) => budgetGrowths(adr).growths).filter(
    (growth) => growth.name === name,
  )
  const [next] = later
  return next === undefined ? valueAfterAdrs(name) : { value: next.from, quantum: next.quantum }
}

describe('ADR 0089', () => {
  it("names every function of the Pi synchronous hooks' folder, as its rule reason does", () => {
    const reason = NODE_BUILTIN_OWNERS.find((owner) => owner.owners.includes(SYNC_HOOKS))?.reason
    for (const name of syncHookFunctions()) {
      expect(adrEntry(SYNC_HOOKS)).toContain(`\`${name}\``)
      expect(reason).toContain(name)
    }
  })

  it('states each budget growth in whole quanta of the budget it changed', () => {
    const { metrics, entries, growths } = budgetGrowths(ADR)
    expect(metrics).toEqual([
      'main.startup.<entry>.bytes',
      'main.startup.modules',
      'main.boot.bytes',
      'main.lazy-modules.bytes',
    ])
    expect(entries).toEqual(['gui', 'session-host', 'hive', 'run', 'mcp'])
    for (const { name, from, to, count, quantum } of growths) {
      expect(valueAfter(name), name).toEqual({ value: to, quantum })
      expect(from + count * quantum, name).toBe(to)
    }
  })

  it('leads each budget a later ADR grows again to its value now', () => {
    for (const adr of LATER_ADRS) {
      const { growths } = budgetGrowths(adr)
      expect(growths.length).toBeGreaterThan(0)
      for (const { name, from, to, count, quantum } of growths) {
        expect(valueAfterAdrs(name), name).toEqual({ value: to, quantum })
        expect(from + count * quantum, name).toBe(to)
      }
    }
  })

  it('leads each budget a later change moves, in whole quanta, to where the next ADR starts', () => {
    for (const name of new Set(LATER_CHANGES.map((change) => change.name))) {
      const now = valueAfterLastAdrs(name)
      const changes = LATER_CHANGES.filter((change) => change.name === name)
      changes.forEach(({ from, to }, index) => {
        expect(from, name).toBe(changes[index - 1]?.to ?? from)
        expect(Math.abs(to - from) % Number(now?.quantum), name).toBe(0)
      })
      expect(now?.value, name).toBe(changes.at(-1)?.to)
    }
  })

  it('leads each budget an ADR after the changes changes again to the next one, or to its value now', () => {
    for (const [index, adr] of ADRS_AFTER_CHANGES.entries()) {
      const { growths } = budgetGrowths(adr)
      expect(growths.length).toBeGreaterThan(0)
      for (const { name, from, to, count, quantum } of growths) {
        expect(valueAfterLastAdrs(name, index), name).toEqual({ value: to, quantum })
        expect(from + count * quantum, name).toBe(to)
      }
    }
  })
})
