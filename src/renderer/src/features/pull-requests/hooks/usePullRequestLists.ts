import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { useQueryClient } from '@tanstack/react-query'
import { useChangeRequestList } from '@/queries/change-request-page'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import type { PullRequestListView } from '../lib/pull-request-list-model'
import {
  type PullRequestFilters,
  usePullRequestsViewStore,
} from '../state/pull-requests-view-store'

/** The open requests of one view under the page's filters, as the Host's list takes them. */
export function listQuery(view: PullRequestListView, filters: PullRequestFilters) {
  const query: ChangeRequestListQuery = { view, state: 'open', filters }
  return query
}

/**
 * Both views the page shows, read together: "All" is the two grouped, and each tab's count comes
 * from its own view. Refresh reads every list again, extra pages included.
 */
export function usePullRequestLists() {
  const filters = usePullRequestsViewStore((state) => state.filters)
  const review = useChangeRequestList(listQuery('review-requested', filters))
  const mine = useChangeRequestList(listQuery('mine', filters))
  const queryClient = useQueryClient()

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.lists })
  }

  return { review, mine, filters, refreshing: review.refreshing || mine.refreshing, refresh }
}

export type PullRequestLists = ReturnType<typeof usePullRequestLists>
