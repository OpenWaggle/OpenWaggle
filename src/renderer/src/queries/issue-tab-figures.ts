import type { IssueListView } from '@shared/types/issue-page'
import { useQueries } from '@tanstack/react-query'
import { type IssueFigure, assignedIssuesFigure } from './issue-figure-count'
import { issueListQueryOptions } from './issue-page'

const ISSUE_TAB_VIEWS: readonly IssueListView[] = ['assigned', 'authored', 'involved', 'all']

/**
 * The open issues each tab holds, for the tab names: the first page of each view's own unfiltered
 * list on the chosen host, read once the page is mounted. A view that has not answered is null.
 * The list that is on screen, unfiltered, is the same read, so it costs nothing more.
 */
export function useIssueTabFigures(host: string | null) {
  const reads = useQueries({
    queries: ISSUE_TAB_VIEWS.map((view) =>
      issueListQueryOptions({ view, state: 'open', ...(host === null ? {} : { host }) }),
    ),
  })
  const figures: Record<IssueListView, IssueFigure | null> = {
    assigned: null,
    authored: null,
    involved: null,
    all: null,
  }
  ISSUE_TAB_VIEWS.forEach((view, index) => {
    const data = reads[index]?.data
    figures[view] = data === undefined ? null : assignedIssuesFigure(data)
  })
  return figures
}
