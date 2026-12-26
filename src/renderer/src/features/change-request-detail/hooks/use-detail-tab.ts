import { useNavigate, useRouterState } from '@tanstack/react-router'
import { type DetailTab, detailTabOf, detailTabSearchValue } from '../model/detail-tab'

function searchTab(search: unknown) {
  if (typeof search !== 'object' || search === null || !('tab' in search)) return undefined
  return search.tab
}

/**
 * The detail's tab, kept in the route's `tab` search value so a link lands on a tab. A change
 * replaces the history entry: Back leaves the request, it does not walk its tabs.
 */
export function useDetailTab() {
  const navigate = useNavigate()
  const tab = useRouterState({ select: (state) => detailTabOf(searchTab(state.location.search)) })
  const select = (next: DetailTab) => {
    void navigate({
      to: '.',
      search: (previous) => ({ ...previous, tab: detailTabSearchValue(next) }),
      replace: true,
    })
  }
  return { tab, select }
}
