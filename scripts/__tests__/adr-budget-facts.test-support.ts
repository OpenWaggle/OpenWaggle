import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', '..')

const budgets: unknown = JSON.parse(
  readFileSync(path.join(ROOT, 'performance/perf-budgets.json'), 'utf8'),
)

/** A budget's value and quantum, read without trusting the file's shape. */
export function budget(metric: string) {
  if (typeof budgets !== 'object' || budgets === null || !('metrics' in budgets)) return null
  const { metrics } = budgets
  if (typeof metrics !== 'object' || metrics === null) return null
  const entry: unknown = Reflect.get(metrics, metric)
  if (typeof entry !== 'object' || entry === null) return null
  const value: unknown = Reflect.get(entry, 'value')
  const quantum: unknown = Reflect.get(entry, 'quantum')
  return { value, quantum }
}
/** A budget change: `from … to … (+n × quantum)`, or `(−n × quantum)` for one that shrank. */
const BUDGET_GROWTH =
  /`(main\.[\w.<>-]+)`[^`]*? from ([\d,]+) to ([\d,]+) \(([+−])(\d+) × ([\d,]+)\)/gu

function number(text: string) {
  return Number(text.replaceAll(',', ''))
}

/** The budget growths an ADR's "The main bundle's budgets" line states, each per entry. */
export function budgetGrowths(adr: string) {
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
