import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import { useQueryClient } from '@tanstack/react-query'
import { useChangeRequestList, useReadHostPageLists } from '@/queries/change-request-page'
import { changeRequestPageKeys } from '@/queries/change-request-page-keys'
import { hostFilters } from '../lib/pull-request-filters'
import type { PullRequestListView } from '../lib/pull-request-list-model'
import { syncedCopiesOf } from '../lib/pull-request-synced-rows'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'

const VIEWS: readonly PullRequestListView[] = ['review-requested', 'mine', 'involved']

/** The open requests of one view under the page's filters, as the Host's list takes them. */
export function listQuery(view: PullRequestListView, filters: ChangeRequestListQuery['filters']) {
  const query: ChangeRequestListQuery = { view, state: 'open', filters }
  return query
}

/**
 * The three views the page shows, read together: "All" groups them, and each tab's count comes
 * from its own view. Refresh reads every list again, extra pages included. `shownPage` names the
 * later pages "Show more" opened, whose rows join the synced requests too.
 */
export function usePullRequestLists(shownPage: (pageId: string) => boolean) {
  const choice = usePullRequestsViewStore((state) => state.filters)
  const filters = hostFilters(choice)
  const review = useChangeRequestList(listQuery('review-requested', filters))
  const mine = useChangeRequestList(listQuery('mine', filters))
  const involved = useChangeRequestList(listQuery('involved', filters))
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
