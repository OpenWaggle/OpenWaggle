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
const BUDGET_GROWTH = /`(main\.[\w.<>-]+)`[^`]*? from ([\d,]+) to ([\d,]+) \(\+(\d+) × ([\d,]+)\)/gu

function number(text: string) {
  return Number(text.replaceAll(',', ''))
}

/** `metric`'s budget counts in `quantum` and holds at least the value the ADR left it at. */
function expectGrownFrom(metric: string, value: number, quantum: number) {
  const current = budget(metric)
  expect(current?.quantum, metric).toBe(quantum)
  expect(Number(current?.value), metric).toBeGreaterThanOrEqual(value)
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
    const line = ADR.split('\n').find((text) => text.startsWith("- The main bundle's budgets"))
    const growths = [...(line ?? '').matchAll(BUDGET_GROWTH)]
    expect(growths.map((growth) => growth[1])).toEqual([
      'main.startup.<entry>.bytes',
      'main.startup.modules',
      'main.boot.bytes',
      'main.lazy-modules.bytes',
    ])
    // The startup bytes line names its entries in parentheses: each has its own budget.
    const entries = /\(([a-z-]+(?:, [a-z-]+)+)\)/u.exec(line ?? '')?.[1]?.split(', ') ?? []
    expect(entries).toEqual(['gui', 'session-host', 'hive', 'run', 'mcp'])
    for (const [, metric = '', from = '', to = '', count = '', quantum = ''] of growths) {
      const metrics = metric.includes('<entry>')
        ? entries.map((entry) => metric.replace('<entry>', entry))
        : [metric]
      // The ADR states the growth its own change made; a later change may grow a budget again.
      for (const name of metrics) expectGrownFrom(name, number(to), number(quantum))
      expect(number(from) + number(count) * number(quantum), metric).toBe(number(to))
    }
  })
})
