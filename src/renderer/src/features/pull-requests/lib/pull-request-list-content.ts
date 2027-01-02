import type { ChangeRequestPageList } from '@shared/types/change-request-page'
import {
  groupOf,
  type PullRequestGroup,
  type PullRequestHostFailure,
  type PullRequestListTab,
  type PullRequestListView,
  splitSharedFailures,
} from './pull-request-list-model'
import { NO_SYNCED_COPIES, rowUrls, type SyncedCopiesByUrl } from './pull-request-synced-rows'

/** One view's read, as `usePullRequestLists` answers it. */
export interface ViewRead {
  readonly result: ChangeRequestPageList | null
  readonly error: unknown
  /** When `result` was read, epoch milliseconds; 0 before it was. */
  readonly readAt?: number
  /** Connected hosts still in flight for this view (multi-host progressive arrival). */
  readonly pendingHosts?: readonly string[]
  /** When a last-known snapshot is shown while live reads refresh; null once live data settled. */
  readonly cachedAt?: number | null
}

/** What the list area shows for a tab. */
export type PullRequestListContent =
  | { readonly kind: 'loading' }
  /** The Host could not be asked: an older Host, or a lost connection. */
  | { readonly kind: 'error'; readonly error: unknown }
  /** No Source control host is connected, so there is nothing to list. */
  | { readonly kind: 'no-host' }
  /** The hosts answered and nothing matched; `filtered` says whether filters narrowed it. */
  | {
      readonly kind: 'empty'
      readonly filtered: boolean
      readonly shared: readonly PullRequestHostFailure[]
    }
  | {
      readonly kind: 'groups'
      readonly shared: readonly PullRequestHostFailure[]
      readonly groups: readonly PullRequestGroup[]
      /** Views of "All" still waiting on their first host answer while other views show rows. */
      readonly pendingViews: readonly PullRequestListView[]
    }

function tabViews(tab: PullRequestListTab) {
  // "All" is every request that involves the person, grouped: what waits on their review, what
  // is theirs, then the rest of the involved view.
  const views: readonly PullRequestListView[] =
    tab === 'all' ? ['review-requested', 'mine', 'involved'] : [tab]
  return views
}

function groupsOf(
  reads: readonly (readonly [PullRequestListView, ChangeRequestPageList])[],
  copies: SyncedCopiesByUrl,
  search: string,
) {
  const shown = new Set<string>()
  return reads.map(([view, list]) => {
    // A request shows once, in the first group that holds it. A synced row stands for both
    // copies, so both addresses are shown (a later page's lone copy is then left out too).
    const group = groupOf(view, list, shown, copies, search)
    for (const url of group.rows.flatMap(rowUrls)) shown.add(url)
    return group
  })
}

/** The list area's state for a tab, from the reads of the views it shows. */
export function pullRequestListContent(
  tab: PullRequestListTab,
  reads: Readonly<Record<PullRequestListView, ViewRead>>,
  filtered: boolean,
  copies: SyncedCopiesByUrl = NO_SYNCED_COPIES,
  search = '',
) {
  const views = tabViews(tab)
  const lists: (readonly [PullRequestListView, ChangeRequestPageList])[] = []
  const pendingViews: PullRequestListView[] = []
  let firstError: unknown = null
  for (const view of views) {
    const { result, error } = reads[view]
    if (result === null) {
      if (error) {
        if (firstError === null) firstError = error
      } else {
        pendingViews.push(view)
      }
      continue
    }
    lists.push([view, result])
  }
  const hasPendingHosts = views.some((view) => (reads[view].pendingHosts?.length ?? 0) > 0)
  const hasAnyHost = lists.some(([, list]) => list.hosts.length > 0)
  if (firstError !== null) {
    const failed: PullRequestListContent = { kind: 'error', error: firstError }
    return failed
  }
  if (!hasAnyHost) {
    if (pendingViews.length > 0 || hasPendingHosts) {
      const loading: PullRequestListContent = { kind: 'loading' }
      return loading
    }
    const none: PullRequestListContent = filtered
      ? { kind: 'empty', filtered, shared: [] }
      : { kind: 'no-host' }
    return none
  }
  const { shared, groups } = splitSharedFailures(groupsOf(lists, copies, search))
  const hasRowsOrFailures = groups.some(
    (group) => group.rows.length > 0 || group.failures.length > 0 || group.more.length > 0,
  )
  if (!hasRowsOrFailures) {
    if (pendingViews.length > 0 || hasPendingHosts) {
      const loading: PullRequestListContent = { kind: 'loading' }
      return loading
    }
    const empty: PullRequestListContent = { kind: 'empty', filtered, shared }
    return empty
  }
  const ready: PullRequestListContent = { kind: 'groups', shared, groups, pendingViews }
  return ready
}

/**
 * When the oldest rows a tab shows were read, if a read of one of its views failed after it had
 * answered: the list keeps those rows and says how old they are. Null while every read is current.
 */
export function staleListReadAt(
  tab: PullRequestListTab,
  reads: Readonly<Record<PullRequestListView, ViewRead>>,
) {
  const stale = tabViews(tab)
    .map((view) => reads[view])
    .filter((read) => read.result !== null && Boolean(read.error))
    .map((read) => read.readAt ?? 0)
  return stale.length === 0 ? null : Math.min(...stale)
}

/**
 * Oldest cached snapshot timestamp across views of `tab` currently showing last-known rows while
 * live reads refresh; null when live data has settled.
 */
export function cachedListReadAt(
  tab: PullRequestListTab,
  reads: Readonly<Record<PullRequestListView, ViewRead>>,
) {
  const cached = tabViews(tab)
    .map((view) => reads[view].cachedAt ?? null)
    .filter((at): at is number => at !== null)
  return cached.length === 0 ? null : Math.min(...cached)
}

/** Distinct connected hosts still loading across the views of `tab`. */
export function pendingListHosts(
  tab: PullRequestListTab,
  reads: Readonly<Record<PullRequestListView, ViewRead>>,
) {
  const hosts = new Set<string>()
  for (const view of tabViews(tab)) {
    for (const host of reads[view].pendingHosts ?? []) hosts.add(host)
  }
  return [...hosts]
}
