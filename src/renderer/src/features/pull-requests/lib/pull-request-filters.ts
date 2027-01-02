import type { CHANGE_REQUEST_LIST_CHECKS } from '@shared/schemas/change-request-page'
import type {
  ChangeRequestHostList,
  ChangeRequestListQuery,
} from '@shared/types/change-request-page'

/*
 * Story 36's filters as the page holds them: one choice per filter, null for "any". The Host's
 * list takes them as its own filters (`hostFilters`); a saved view will be one of these.
 */

export type PullRequestChecksFilter = (typeof CHANGE_REQUEST_LIST_CHECKS)[number]

export interface PullRequestFilterChoice {
  /** A project's path: only requests of its repository. */
  readonly project: string | null
  readonly host: string | null
  readonly checks: PullRequestChecksFilter | null
  /** True for drafts only, false to hide drafts. */
  readonly draft: boolean | null
  readonly label: string | null
  /** An author's login. */
  readonly author: string | null
}

export const NO_FILTERS: PullRequestFilterChoice = {
  project: null,
  host: null,
  checks: null,
  draft: null,
  label: null,
  author: null,
}

/** Every filter, in order; the host is chosen in the page's bar. */
export const FILTER_CHIPS = ['project', 'checks', 'label', 'draft', 'author'] as const

/** The filters with a chip of their own in the bar, as the design draws them. */
export const BAR_FILTER_CHIPS = ['project', 'checks', 'label'] as const

export type PullRequestFilterChip = (typeof FILTER_CHIPS)[number]

export function hasFilters(choice: PullRequestFilterChoice) {
  return setFilterCount(choice) > 0
}

/** How many filters are on, the host's included. */
export function setFilterCount(choice: PullRequestFilterChoice) {
  return Object.values(choice).filter((value) => value !== null).length
}

/** The Host's filters for a choice: an absent filter keeps every request. */
export function hostFilters(choice: PullRequestFilterChoice) {
  const filters: ChangeRequestListQuery['filters'] = {
    ...(choice.project === null ? {} : { projectPaths: [choice.project] }),
    ...(choice.host === null ? {} : { hosts: [choice.host] }),
    ...(choice.checks === null ? {} : { checks: choice.checks }),
    ...(choice.draft === null ? {} : { draft: choice.draft }),
    ...(choice.label === null ? {} : { labels: [choice.label] }),
    ...(choice.author === null ? {} : { author: choice.author }),
  }
  return filters
}

export const CHECKS_WORDS: Readonly<Record<PullRequestChecksFilter, string>> = {
  passing: 'Passing',
  failing: 'Failing',
  pending: 'Running',
}

export const FILTER_NAMES: Readonly<Record<PullRequestFilterChip, string>> = {
  project: 'Project',
  checks: 'Checks',
  draft: 'Draft',
  label: 'Label',
  author: 'Author',
}

/** What an active chip says, after the filter's name; null when the filter is off. */
export function chipValue(
  chip: PullRequestFilterChip,
  choice: PullRequestFilterChoice,
  projectLabel: (path: string) => string,
) {
  if (chip === 'project') return choice.project === null ? null : projectLabel(choice.project)
  if (chip === 'checks') return choice.checks === null ? null : CHECKS_WORDS[choice.checks]
  if (chip === 'draft') {
    if (choice.draft === null) return null
    return choice.draft ? 'Drafts only' : 'No drafts'
  }
  return choice[chip]
}

/** The flag a filter's field needs; the others are on every request. */
const FILTER_NEEDS: Partial<Record<PullRequestFilterChip, 'checks' | 'draftRequests' | 'labels'>> =
  {
    checks: 'checks',
    draft: 'draftRequests',
    label: 'labels',
  }

/**
 * Whether "+ Filter" offers `chip`: some host on the page can say what it filters on, or does not
 * say what it can do. A host whose rows do not say how their checks stand (TanStack Source) has no
 * row the Checks filter could keep.
 */
export function offersFilter(chip: PullRequestFilterChip, parts: readonly ChangeRequestHostList[]) {
  const flag = FILTER_NEEDS[chip]
  if (flag === undefined || parts.length === 0) return true
  // Null: no driver, or its support did not load, so the host says nothing either way.
  return parts.some((part) => part.capabilities === null || part.capabilities[flag])
}
