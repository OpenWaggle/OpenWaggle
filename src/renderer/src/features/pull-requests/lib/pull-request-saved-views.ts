import type { ChangeRequestListQuery } from '@shared/types/change-request-page'
import type { ChangeRequestSavedViewQuery } from '../state/change-request-saved-views-store'
import {
  CHECKS_WORDS,
  chipValue,
  FILTER_CHIPS,
  hostFilters,
  NO_FILTERS,
  type PullRequestFilterChoice,
} from './pull-request-filters'
import {
  PULL_REQUEST_TAB_LABELS,
  type PullRequestListTab,
  tabView,
  viewTab,
} from './pull-request-list-model'

/*
 * A saved view (story 36) is the tab and the filters, kept as the Host's list query so a later
 * version reads it the same way. The page shows the one that matches what is on screen as chosen.
 */

/** The longest name a saved view keeps, as the store cuts it. */
export const SAVED_VIEW_NAME_MAX = 80

/** The page's tab and filters as a saved view keeps them. */
export function savedViewQuery(tab: PullRequestListTab, choice: PullRequestFilterChoice) {
  const query: ChangeRequestSavedViewQuery = {
    view: tabView(tab),
    state: 'open',
    filters: hostFilters(choice),
  }
  return query
}

function isChecks(value: string | undefined): value is keyof typeof CHECKS_WORDS {
  return value !== undefined && Object.hasOwn(CHECKS_WORDS, value)
}

/** The tab and filters a saved view opens; a filter the page shows one value of takes the first. */
export function openedView(query: ChangeRequestSavedViewQuery) {
  const { filters } = query
  const choice: PullRequestFilterChoice = {
    ...NO_FILTERS,
    project: filters.projectPaths?.[0] ?? null,
    host: filters.hosts?.[0] ?? null,
    checks: isChecks(filters.checks) ? filters.checks : null,
    draft: filters.draft ?? null,
    label: filters.labels?.[0] ?? null,
    author: filters.author ?? null,
  }
  return { tab: viewTab(query.view), choice }
}

function canonical(query: Pick<ChangeRequestListQuery, 'view' | 'state' | 'filters'>) {
  const { filters } = query
  return JSON.stringify([
    query.view,
    query.state,
    filters.projectPaths ?? [],
    filters.hosts ?? [],
    filters.checks ?? null,
    filters.draft ?? null,
    filters.labels ?? [],
    filters.author ?? null,
  ])
}

/** Whether a saved view shows what the page shows now. */
export function sameView(left: ChangeRequestSavedViewQuery, right: ChangeRequestSavedViewQuery) {
  return canonical(left) === canonical(right)
}

/** A name to start from: the tab, then each filter's value ("Mine · Failing · bug"). */
export function suggestedViewName(
  tab: PullRequestListTab,
  choice: PullRequestFilterChoice,
  projectLabel: (path: string) => string,
) {
  const values = FILTER_CHIPS.flatMap((chip) => chipValue(chip, choice, projectLabel) ?? [])
  return [PULL_REQUEST_TAB_LABELS[tab], choice.host ?? [], ...values].flat().join(' · ')
}
