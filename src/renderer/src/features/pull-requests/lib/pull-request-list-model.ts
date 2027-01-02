import type { ChangeRequestFailure } from '@shared/types/change-request-driver'
import type { ChangeRequestPageList } from '@shared/types/change-request-page'
import type { SourceControlProviderId } from '@shared/types/change-request'
import { rowMatchesSearch } from './pull-request-search'
import {
  NO_SYNCED_COPIES,
  type PullRequestRowData,
  rowOf,
  rowUrls,
  type SyncedCopiesByUrl,
} from './pull-request-synced-rows'

/*
 * What the Pull requests list shows, from the Host's per-host parts (issue #702, stories 35 to 37).
 * A host that answered gives rows; one that failed gives one quiet row of its own, beside the
 * others. "All" is the Host's `involved` view, grouped by what waits on the person's review,
 * what is theirs, and the rest (story 35).
 */

/** The Host's list views the page reads. */
export type PullRequestListView = 'review-requested' | 'mine' | 'involved'

/** The tabs above the list: one view, or every request that involves the person, grouped. */
export type PullRequestListTab = Exclude<PullRequestListView, 'involved'> | 'all'

export const PULL_REQUEST_LIST_TABS = ['all', 'review-requested', 'mine'] as const

export const PULL_REQUEST_TAB_LABELS: Readonly<Record<PullRequestListTab, string>> = {
  all: 'All',
  'review-requested': 'Needs my review',
  mine: 'Mine',
}

/** Each view's group heading under "All"; `involved` holds what neither other view does. */
export const PULL_REQUEST_GROUP_LABELS: Readonly<Record<PullRequestListView, string>> = {
  'review-requested': 'Needs my review',
  mine: 'Mine',
  involved: 'Other',
}

/**
 * What "Other" holds, since its heading names no tab. `involved` asks the host for `involves:@me`
 * and `review-requested:@me`, and the groups above take theirs out, so what is left mentions the
 * person or carries their comment, plus a request of theirs that its own group has not read yet.
 */
export const OTHER_GROUP_HINT =
  'Requests that mention you or that you commented on. A request of yours, or one waiting on your review, shows here until its own group lists it.'

/** The Host's view a tab reads, and the tab a saved view's view opens. */
export function tabView(tab: PullRequestListTab) {
  return tab === 'all' ? 'involved' : tab
}

export function viewTab(view: PullRequestListView) {
  const tab: PullRequestListTab = view === 'involved' ? 'all' : view
  return tab
}

/** A host that could not be read, with the reason it answered. */
export interface PullRequestHostFailure {
  readonly provider: SourceControlProviderId
  readonly host: string
  readonly failure: ChangeRequestFailure
}

/** A host whose first page has more rows behind it. */
export interface PullRequestHostCursor {
  readonly host: string
  readonly cursor: string
}

/** One view's part of the list: its rows newest first, the hosts with more, and the failed ones. */
export interface PullRequestGroup {
  readonly view: PullRequestListView
  readonly rows: readonly PullRequestRowData[]
  readonly more: readonly PullRequestHostCursor[]
  readonly failures: readonly PullRequestHostFailure[]
}

function updatedAtMs(row: PullRequestRowData) {
  const time = row.updatedAt === null ? Number.NaN : Date.parse(row.updatedAt)
  return Number.isNaN(time) ? 0 : time
}

/** Newest-updated first across hosts; a request that has no time goes last. */
export function newestFirst(rows: readonly PullRequestRowData[]) {
  return [...rows].sort((left, right) => updatedAtMs(right) - updatedAtMs(left))
}

/**
 * One view's rows, more and failures, from the Host's answer; `hide` drops rows shown elsewhere.
 * A synced request is one row (`copies`), whichever of its copies the view lists, and it is
 * dropped when either copy shows elsewhere. `search` keeps the rows the list's search box matches.
 */
export function groupOf(
  view: PullRequestListView,
  list: ChangeRequestPageList,
  hide: ReadonlySet<string> = new Set(),
  copies: SyncedCopiesByUrl = NO_SYNCED_COPIES,
  search = '',
) {
  const rows: PullRequestRowData[] = []
  const held = new Set(hide)
  const more: PullRequestHostCursor[] = []
  const failures: PullRequestHostFailure[] = []
  for (const part of list.hosts) {
    if (!part.outcome.ok) {
      // A host that cannot answer a view (no driver, or one that cannot search the host) answers
      // `unsupported`. Review and Mine say so, since the person counts on those groups; Other
      // leaves it out, to say it once.
      if (part.outcome.code === 'unsupported' && view === 'involved') continue
      failures.push({ provider: part.provider, host: part.host, failure: part.outcome })
      continue
    }
    for (const item of part.outcome.value.items) {
      const row = rowOf(item, copies)
      if (!rowMatchesSearch(row, search)) continue
      const urls = rowUrls(row)
      if (urls.some((url) => held.has(url))) continue
      for (const url of urls) held.add(url)
      rows.push(row)
    }
    if (part.outcome.value.nextCursor !== null) {
      more.push({ host: part.host, cursor: part.outcome.value.nextCursor })
    }
  }
  const group: PullRequestGroup = { view, rows: newestFirst(rows), more, failures }
  return group
}

function sameFailure(left: PullRequestHostFailure, right: PullRequestHostFailure) {
  return (
    left.host === right.host &&
    left.failure.code === right.failure.code &&
    left.failure.message === right.failure.message
  )
}

/** Whether `group` says `failure`, or drops it as Other drops what a host cannot answer. */
function holds(group: PullRequestGroup, failure: PullRequestHostFailure) {
  if (group.view === 'involved' && failure.failure.code === 'unsupported') return true
  return group.failures.some((other) => sameFailure(failure, other))
}

/**
 * A host that failed alike in every group is said once, above them; one that failed in one view
 * only (a host listed per project cannot say what waits on the person's review) stays there.
 */
export function splitSharedFailures(groups: readonly PullRequestGroup[]) {
  const [first, ...others] = groups
  if (first === undefined || others.length === 0) return { shared: [], groups }
  const shared = first.failures.filter((failure) => others.every((group) => holds(group, failure)))
  const isShared = (failure: PullRequestHostFailure) =>
    shared.some((entry) => sameFailure(entry, failure))
  return {
    shared,
    groups: groups.map((group) => ({
      ...group,
      failures: group.failures.filter((failure) => !isShared(failure)),
    })),
  }
}

/** How many a tab holds: exact when every host read its last page, "n+" otherwise. */
export function groupCountLabel(group: PullRequestGroup) {
  const count = String(group.rows.length)
  return group.more.length > 0 ? `${count}+` : count
}

/** The count as a screen reader hears it after a group's heading: ", 1 request, more to show". */
export function groupCountWords(group: PullRequestGroup) {
  const count = group.rows.length
  const words = `${String(count)} ${count === 1 ? 'request' : 'requests'}`
  return group.more.length > 0 ? `, ${words}, more to show` : `, ${words}`
}

/** Every host the page has heard of, for the host menu, in the order the Host answered. */
export function knownHosts(
  lists: readonly ({
    readonly hosts: readonly { readonly host: string; readonly provider: SourceControlProviderId }[]
  } | null)[],
) {
  const hosts = new Map<string, SourceControlProviderId>()
  for (const list of lists) {
    for (const part of list?.hosts ?? []) {
      if (!hosts.has(part.host)) hosts.set(part.host, part.provider)
    }
  }
  return [...hosts].map(([host, provider]) => ({ host, provider }))
}

/** The labels, authors and projects the loaded rows carry, for the filters' suggestions. */
export function loadedValues(lists: readonly (ChangeRequestPageList | null)[]) {
  const labels = new Set<string>()
  const authors = new Set<string>()
  const projects = new Set<string>()
  for (const part of lists.flatMap((list) => list?.hosts ?? [])) {
    if (!part.outcome.ok) continue
    for (const row of part.outcome.value.items) {
      if (row.author !== null) authors.add(row.author)
      if (row.projectPath !== null) projects.add(row.projectPath)
      for (const label of row.labels ?? []) labels.add(label.name)
    }
  }
  const sorted = (values: Set<string>) =>
    [...values].sort((left, right) => left.localeCompare(right))
  return { labels: sorted(labels), authors: sorted(authors), projects: [...projects] }
}
