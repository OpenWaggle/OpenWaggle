import type { UsageCostLayoutQuery, UsageCostQuery } from '@shared/types/usage-cost'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'

/** Usage & Cost data, scanned from Pi session records on demand. */

const VIEW_REFRESH_INTERVAL_MS = 60_000
/** Reopening the page within this long shows the last numbers at once while they refresh. */
const LAYOUT_CACHE_MS = 30 * 60_000

export const usageCostQueryKeys = {
  view: (query: UsageCostQuery) => ['usageCostView', query] as const,
  /** Every Usage layout answer, for "is any of them updating" and a full refresh. */
  layouts: ['usageCostLayout'] as const,
  layout: (query: UsageCostLayoutQuery) => ['usageCostLayout', query] as const,
}

/** The view the sidebar's today's spend reads (`useTodaySpend`). */
export function usageCostViewQueryOptions(query: UsageCostQuery) {
  return queryOptions({
    queryKey: usageCostQueryKeys.view(query),
    queryFn: () => api.getUsageCostView(query),
    // Totals are never older than the moment the view opened; a visible
    // re-check keeps an open page fresh without any background scanning.
    refetchInterval: VIEW_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  })
}

/**
 * One Usage layout of the page (docs/specs/usage-cost-layouts.md). A changed range or origin keeps
 * the previous answer on screen until the new one lands, so the page never blanks.
 */
export function usageCostLayoutQueryOptions(query: UsageCostLayoutQuery) {
  return queryOptions({
    queryKey: usageCostQueryKeys.layout(query),
    queryFn: () => api.getUsageCostLayout(query),
    placeholderData: keepPreviousData,
    gcTime: LAYOUT_CACHE_MS,
    refetchInterval: VIEW_REFRESH_INTERVAL_MS,
    refetchIntervalInBackground: false,
  })
}
