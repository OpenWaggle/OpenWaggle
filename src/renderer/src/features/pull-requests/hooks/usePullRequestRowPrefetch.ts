import { useQueryClient } from '@tanstack/react-query'
import { type FocusEvent, useEffect, useRef } from 'react'
import { changeRequestDetailQueryOptions } from '@/queries/change-request-page-sections'
import {
  CHANGE_REQUEST_READ_STALE_MS,
  changeRequestChecksQueryOptions,
} from '@/queries/change-request-reads'
import { preloadChangeRequestDetail } from '../components/ChangeRequestDetailSlot'

/*
 * Intent-driven row detail prefetch (issue #702): resting the pointer or keyboard focus on a
 * PullRequestRow for 100 ms preloads the lazy detail chunk and prefetches `detail` and `checks`
 * into TanStack Query. Leaving, blurring or scrolling rapidly cancels before any Host call fires,
 * and concurrent prefetches are capped so sweeping through a long list cannot flood the host.
 */

export const ROW_PREFETCH_INTENT_MS = 100
const MAX_INFLIGHT_ROW_PREFETCHES = 2

const inflightUrls = new Set<string>()

/** Clears module-level in-flight tracking (used by tests). */
export function resetPullRequestRowPrefetchForTests() {
  inflightUrls.clear()
}

export function usePullRequestRowPrefetch(url: string, selected: boolean) {
  const queryClient = useQueryClient()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  function cancel() {
    if (timer.current === null) return
    clearTimeout(timer.current)
    timer.current = null
  }

  function runPrefetch() {
    if (selected || inflightUrls.has(url) || inflightUrls.size >= MAX_INFLIGHT_ROW_PREFETCHES) {
      return
    }
    void preloadChangeRequestDetail().catch(() => undefined)
    const detailOptions = changeRequestDetailQueryOptions(url)
    const checksOptions = changeRequestChecksQueryOptions(url)
    const detailState = queryClient.getQueryState(detailOptions.queryKey)
    const detailFresh =
      detailState?.data !== undefined &&
      Date.now() - detailState.dataUpdatedAt < CHANGE_REQUEST_READ_STALE_MS
    if (detailFresh) return
    inflightUrls.add(url)
    void Promise.all([queryClient.query(detailOptions), queryClient.query(checksOptions)])
      .catch(() => undefined)
      .finally(() => {
        inflightUrls.delete(url)
      })
  }

  function schedule() {
    if (selected) return
    cancel()
    timer.current = setTimeout(() => {
      timer.current = null
      runPrefetch()
    }, ROW_PREFETCH_INTENT_MS)
  }

  return {
    onPointerEnter: schedule,
    onPointerLeave: cancel,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.target instanceof Node && event.currentTarget.contains(event.target)) schedule()
    },
    onBlur: cancel,
  }
}
