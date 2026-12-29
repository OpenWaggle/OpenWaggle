import type { IssueListQuery } from '@shared/types/issue-page'
import { useIssueList } from '@/queries/issue-page'
import { toHostIssueFilters } from '../lib/issue-filters'
import { useIssuesViewStore } from '../state/issues-view-store'

export function buildIssueListQuery(
  view: IssueListQuery['view'],
  state: IssueListQuery['state'],
  host: string | null,
  filters: ReturnType<typeof toHostIssueFilters>,
) {
  const query: IssueListQuery = {
    view,
    state,
    ...(host === null ? {} : { host }),
    ...(filters === undefined ? {} : { filters }),
  }
  return query
}

export function useIssuesListQuery() {
  const view = useIssuesViewStore((store) => store.view)
  const state = useIssuesViewStore((store) => store.state)
  const filters = useIssuesViewStore((store) => store.filters)
  const query = buildIssueListQuery(view, state, filters.host, toHostIssueFilters(filters))
  const list = useIssueList(query)
  return { ...list, query, view, state, choice: filters }
}
