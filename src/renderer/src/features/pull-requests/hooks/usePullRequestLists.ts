import type {
  ChangeRequestListQuery,
  ChangeRequestPageList,
} from '@shared/types/change-request-page'
import { useQueryClient } from '@tanstack/react-query'
import {
  useCachedChangeRequestList,
  useChangeRequestFigure,
  useProgressiveChangeRequestList,
  useReadHostPageLists,
} from '@/queries/change-request-page'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { hasFilters, hostFilters } from '../lib/pull-request-filters'
import type { PullRequestListView } from '../lib/pull-request-list-model'
import { syncedCopiesOf } from '../lib/pull-request-synced-rows'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'

const VIEWS: readonly PullRequestListView[] = ['review-requested', 'mine', 'involved']

/** The open requests of one view under the page's filters, as the Host's list takes them. */
export function listQuery(view: PullRequestListView, filters: ChangeRequestListQuery['filters']) {
  const query: ChangeRequestListQuery = { view, state: 'open', filters }
  return query
}

/** Merges answered live hosts with cached parts for hosts still pending so rows never flicker. */
function mergeLiveWithCached(
  live: ChangeRequestPageList | null,
  cached: ChangeRequestPageList | null,
  pendingHosts: readonly string[],
) {
  if (live === null) return { result: cached, usedCached: cached !== null }
  if (cached === null || pendingHosts.length === 0) return { result: live, usedCached: false }
  const pending = new Set(pendingHosts.map((host) => host.toLowerCase()))
  const answered = new Set(live.hosts.map((part) => part.host.toLowerCase()))
  const kept = cached.hosts.filter((part) => {
    const key = part.host.toLowerCase()
    return pending.has(key) && !answered.has(key)
  })
  return kept.length === 0
    ? { result: live, usedCached: false }
    : { result: { hosts: [...live.hosts, ...kept] }, usedCached: true }
}

function useCachedView(
  query: ChangeRequestListQuery,
  unfiltered: boolean,
  connectedHosts: readonly string[],
) {
  const live = useProgressiveChangeRequestList(query, connectedHosts)
  // Ask the Host for its persisted/in-memory last-known snapshot on cold opens (zero network,
  // and short-circuits offline when no host is connected, so we do not wait on `figure`).
  const needsSnapshot = unfiltered && live.result === null
  const hostSnapshot = useCachedChangeRequestList(query, needsSnapshot)
  const snapshot =
    unfiltered && hostSnapshot !== null && hostSnapshot.hosts.length > 0 ? hostSnapshot : null
  const { result, usedCached } = mergeLiveWithCached(live.result, snapshot, live.pendingHosts)
  return {
    result,
    refreshing: live.refreshing,
    error: live.error,
    readAt: live.readAt > 0 ? live.readAt : (snapshot?.cachedAt ?? 0),
    pendingHosts: live.pendingHosts,
    cachedAt: usedCached ? (snapshot?.cachedAt ?? 0) : null,
  }
}

/**
 * The three views the page shows, read together: "All" groups them, and each tab's count comes
 * from its own view. When two or more hosts are connected, each host is read in parallel so faster
 * hosts paint immediately; unfiltered views paint the Host's last-known snapshot at once while
 * marked as refreshing.
 */
export function usePullRequestLists(shownPage: (pageId: string) => boolean) {
  const choice = usePullRequestsViewStore((state) => state.filters)
  const filters = hostFilters(choice)
  const unfiltered = !hasFilters(choice)
  const { figure } = useChangeRequestFigure()
  const connectedHosts = figure?.hosts.map((entry) => entry.host) ?? []
  const review = useCachedView(listQuery('review-requested', filters), unfiltered, connectedHosts)
  const mine = useCachedView(listQuery('mine', filters), unfiltered, connectedHosts)
  const involved = useCachedView(listQuery('involved', filters), unfiltered, connectedHosts)
  const laterPages = useReadHostPageLists(
    VIEWS.map((view) => listQuery(view, filters)),
    shownPage,
  )
  const queryClient = useQueryClient()

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.lists })
  }

  return {
    review,
    mine,
    involved,
    // A synced request is one row in every tab and group, by the pairs every page read holds.
    copies: syncedCopiesOf([review.result, mine.result, involved.result, ...laterPages]),
    choice,
    filters,
    refreshing: review.refreshing || mine.refreshing || involved.refreshing,
    refresh,
  }
}

export type PullRequestLists = ReturnType<typeof usePullRequestLists>
