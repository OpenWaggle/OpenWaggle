import { match } from '@openwaggle/ts-match'
import type { IssueHostList } from '@shared/types/issue-page'
import type { IssueListFilterName, IssueListFilters } from '@shared/types/issue-tracker'

export interface IssueFilterChoice {
  readonly repository: string | null
  readonly host: string | null
  readonly label: string | null
  readonly author: string | null
  readonly assignee: string | null
  readonly search: string | null
}

export const NO_ISSUE_FILTERS: IssueFilterChoice = {
  repository: null,
  host: null,
  label: null,
  author: null,
  assignee: null,
  search: null,
}

/** Filter chips offered under "+ Filter"; host is chosen in the header menu. */
export const ISSUE_FILTER_CHIPS = ['repository', 'label', 'author', 'assignee', 'search'] as const
export type IssueFilterChip = (typeof ISSUE_FILTER_CHIPS)[number]

export const ISSUE_FILTER_NAMES: Readonly<Record<IssueFilterChip, string>> = {
  repository: 'Repository',
  label: 'Label',
  author: 'Author',
  assignee: 'Assignee',
  search: 'Search',
}

export function setIssueFilterCount(choice: IssueFilterChoice) {
  return Object.values(choice).filter((value) => value !== null).length
}

export function hasIssueFilters(choice: IssueFilterChoice) {
  return setIssueFilterCount(choice) > 0
}

export const ISSUE_FILTER_MAX_LENGTH = 256
const ISSUE_LOGIN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._\-[\]/]*$/u
const DISALLOWED_LABEL_CHARS = /["\r\n\t]+/gu

/** Strips leading `@`, trims, and validates against `issueListQuerySchema`'s login pattern. */
export function normalizeIssueHandle(raw: string) {
  const cleaned = raw.trim().replace(/^@+/u, '').trim()
  if (cleaned === '' || cleaned.length > ISSUE_FILTER_MAX_LENGTH) return null
  return ISSUE_LOGIN_PATTERN.test(cleaned) ? cleaned : null
}

/** Strips disallowed quote/control chars from a label filter so it stays schema-valid. */
export function normalizeIssueLabel(raw: string) {
  const cleaned = raw.replace(DISALLOWED_LABEL_CHARS, '').trim().slice(0, ISSUE_FILTER_MAX_LENGTH)
  return cleaned === '' ? null : cleaned
}

/** Normalizes any filter chip's draft input before storing or sending to `issueListQuerySchema`. */
export function normalizeIssueFilterValue(chip: IssueFilterChip, raw: string) {
  return match(chip)
    .with('author', 'assignee', () => normalizeIssueHandle(raw))
    .with('label', () => normalizeIssueLabel(raw))
    .with('repository', 'search', () => {
      const cleaned = raw.trim().slice(0, ISSUE_FILTER_MAX_LENGTH)
      return cleaned === '' ? null : cleaned
    })
    .exhaustive()
}

export function toHostIssueFilters(choice: IssueFilterChoice) {
  const repository =
    choice.repository === null ? null : normalizeIssueFilterValue('repository', choice.repository)
  const label = choice.label === null ? null : normalizeIssueLabel(choice.label)
  const author = choice.author === null ? null : normalizeIssueHandle(choice.author)
  const assignee = choice.assignee === null ? null : normalizeIssueHandle(choice.assignee)
  const search = choice.search === null ? null : normalizeIssueFilterValue('search', choice.search)
  const filters: IssueListFilters = {
    ...(repository === null ? {} : { repositories: [repository] }),
    ...(label === null ? {} : { labels: [label] }),
    ...(author === null ? {} : { author }),
    ...(assignee === null ? {} : { assignee }),
    ...(search === null ? {} : { search }),
  }
  return Object.keys(filters).length === 0 ? undefined : filters
}

export function issueChipValue(chip: IssueFilterChip, choice: IssueFilterChoice) {
  return choice[chip]
}

const CHIP_TO_HOST_FILTER: Readonly<Record<IssueFilterChip, IssueListFilterName>> = {
  repository: 'repositories',
  label: 'labels',
  author: 'author',
  assignee: 'assignee',
  search: 'search',
}

/**
 * Hides filters that no connected host's `IssueListCapabilities` supports.
 * When no hosts have answered yet (or a host reports `capabilities: null`), all filters stay offered.
 */
export function offersIssueFilter(chip: IssueFilterChip, hosts: readonly IssueHostList[]) {
  if (hosts.length === 0) return true
  const filterName = CHIP_TO_HOST_FILTER[chip]
  return hosts.some((part) => {
    if (part.capabilities === null) return true
    const supportsFeature = match(chip)
      .with('label', () => part.capabilities?.labels ?? true)
      .with('assignee', () => part.capabilities?.assignees ?? true)
      .otherwise(() => true)
    if (!supportsFeature) return false
    if (part.scope === 'projects') return true
    return part.capabilities.hostListFilters.includes(filterName)
  })
}
