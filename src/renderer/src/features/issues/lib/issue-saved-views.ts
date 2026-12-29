import type { IssueListQuery, IssueListView } from '@shared/types/issue-page'
import type { IssueListState } from '@shared/types/issue-tracker'
import {
  ISSUE_FILTER_CHIPS,
  type IssueFilterChoice,
  NO_ISSUE_FILTERS,
  issueChipValue,
  toHostIssueFilters,
} from './issue-filters'
import { ISSUE_VIEW_LABELS } from './issue-list-model'

export const ISSUE_SAVED_VIEW_NAME_MAX = 80

export type IssueSavedViewQuery = Pick<IssueListQuery, 'view' | 'state' | 'host' | 'filters'>

export function buildIssueSavedViewQuery(
  view: IssueListView,
  state: IssueListState,
  choice: IssueFilterChoice,
) {
  const filters = toHostIssueFilters(choice)
  const query: IssueSavedViewQuery = {
    view,
    state,
    ...(choice.host === null ? {} : { host: choice.host }),
    ...(filters === undefined ? {} : { filters }),
  }
  return query
}

export function openIssueSavedView(query: IssueSavedViewQuery) {
  const filters = query.filters
  const choice: IssueFilterChoice = {
    ...NO_ISSUE_FILTERS,
    host: query.host ?? null,
    repository: filters?.repositories?.[0] ?? null,
    label: filters?.labels?.[0] ?? null,
    author: filters?.author ?? null,
    assignee: filters?.assignee ?? null,
    search: filters?.search ?? null,
  }
  return { view: query.view, state: query.state, choice }
}

function canonicalIssueQuery(query: IssueSavedViewQuery) {
  const filters = query.filters
  return JSON.stringify([
    query.view,
    query.state,
    query.host ?? null,
    filters?.repositories ?? [],
    filters?.labels ?? [],
    filters?.author ?? null,
    filters?.assignee ?? null,
    filters?.search ?? null,
  ])
}

export function sameIssueSavedView(left: IssueSavedViewQuery, right: IssueSavedViewQuery) {
  return canonicalIssueQuery(left) === canonicalIssueQuery(right)
}

export function suggestedIssueViewName(
  view: IssueListView,
  state: IssueListState,
  choice: IssueFilterChoice,
) {
  const chipValues = ISSUE_FILTER_CHIPS.flatMap((chip) => issueChipValue(chip, choice) ?? [])
  const statePart = state === 'open' ? [] : [state === 'closed' ? 'Closed' : 'All states']
  const hostPart = choice.host === null ? [] : [choice.host]
  return [ISSUE_VIEW_LABELS[view], ...statePart, ...hostPart, ...chipValues].join(' · ')
}
