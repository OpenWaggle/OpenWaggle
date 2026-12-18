import type { UsageCostQuery, UsageCostView } from '@shared/types/usage-cost'
import { useQuery } from '@tanstack/react-query'
import { usageCostViewQueryOptions } from '@/queries/usage-cost'
import { formatUsd, localDayKey, totalCostUsd } from '../lib/usage-cost-format'

/**
 * The page's own view, over the shortest range that holds today: the scan skips every session file
 * last written before the range starts.
 */
const TODAY_QUERY: UsageCostQuery = { preset: '7d', origin: 'all' }
/** The sidebar is always mounted, so it reads far less often than the open page does. */
const TODAY_SPEND_REFRESH_MS = 300_000

/** Today's spend as the page writes money, or null while it is unknown or nothing was spent. */
export function todaySpendLabel(view: UsageCostView, now: Date) {
  const today = localDayKey(now)
  const bucket = view.days.find((day) => day.day === today)
  const spent = bucket ? totalCostUsd(bucket) : 0
  return spent > 0 ? formatUsd(spent) : null
}

/**
 * Today's spend for the Usage & Cost row in the sidebar (ADR 0090 decision 7), as `$41.80`, or
 * null while it is unknown or zero. It reads the page's view through the same query, and rendering
 * it is the sidebar's job.
 */
export function useTodaySpend() {
  const { data } = useQuery({
    ...usageCostViewQueryOptions(TODAY_QUERY),
    refetchInterval: TODAY_SPEND_REFRESH_MS,
    select: (view) => todaySpendLabel(view, new Date()),
  })
  return data ?? null
}
