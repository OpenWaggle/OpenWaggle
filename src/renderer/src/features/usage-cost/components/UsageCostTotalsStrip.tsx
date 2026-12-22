import { useUsageCostProjects } from '../hooks/use-usage-cost-projects'
import { formatPercent, formatTokenCount, formatUsd, totalCostUsd } from '../lib/usage-cost-format'
import { projectTotals } from '../lib/usage-cost-projects'

const UNKNOWN_VALUE = '—'

/**
 * Spend, tokens, sessions and worktrees of the ticked projects (every project when none is
 * ticked); with a pinned bar, that bar's spend and tokens.
 */
export function UsageCostTotalsStrip() {
  const { layout, chosen, pinned } = useUsageCostProjects()
  const data = layout.data
  const totals = projectTotals(chosen, pinned?.days ?? null)
  const known = data !== null
  const on = pinned === null ? '' : ` on ${pinned.label}`
  const items = [
    {
      label: `Estimated spend${on}`,
      value: known ? formatUsd(totalCostUsd(totals.bucket)) : UNKNOWN_VALUE,
    },
    {
      label: `Tokens${on}`,
      value: known ? formatTokenCount(totals.bucket.tokens.total) : UNKNOWN_VALUE,
    },
    ...(pinned === null
      ? [
          { label: 'Sessions', value: known ? String(totals.sessionCount) : UNKNOWN_VALUE },
          { label: 'Worktrees', value: known ? String(totals.worktreeCount) : UNKNOWN_VALUE },
        ]
      : []),
  ]
  const unpricedShare =
    totals.bucket.tokens.total === 0 ? 0 : totals.bucket.unpricedTokens / totals.bucket.tokens.total

  return (
    <section aria-label="Totals" className="flex flex-col gap-3">
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        {items.map((item) => (
          <div key={item.label} className="flex flex-col">
            <dt className="text-xs text-text-tertiary">{item.label}</dt>
            <dd className="text-lg font-semibold text-text-primary tabular-nums">{item.value}</dd>
          </div>
        ))}
      </dl>
      {totals.bucket.unpricedTokens > 0 ? (
        <p className="rounded-md border border-border bg-bg-secondary px-3 py-2 text-xs text-text-tertiary">
          {formatPercent(unpricedShare)} of these tokens have no recorded price and are excluded
          from cost totals. Cost shown is a floor.
        </p>
      ) : null}
    </section>
  )
}
