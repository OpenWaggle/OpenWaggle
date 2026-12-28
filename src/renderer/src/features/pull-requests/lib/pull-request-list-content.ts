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

/** One view's read, as `useChangeRequestList` answers it. */
export interface ViewRead {
  readonly result: ChangeRequestPageList | null
  readonly error: unknown
  /** When `result` was read, epoch milliseconds; 0 before it was. */
  readonly readAt?: number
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
) {
  const shown = new Set<string>()
  return reads.map(([view, list]) => {
    // A request shows once, in the first group that holds it. A synced row stands for both
    // copies, so both addresses are shown (a later page's lone copy is then left out too).
    const group = groupOf(view, list, shown, copies)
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
) {
  let content: PullRequestListContent = { kind: 'loading' }
  const views = tabViews(tab)
  const lists: (readonly [PullRequestListView, ChangeRequestPageList])[] = []
  for (const view of views) {
    const { result, error } = reads[view]
    if (result === null && error) content = { kind: 'error', error }
    if (result === null) return content
    lists.push([view, result])
  }
  if (lists.every(([, list]) => list.hosts.length === 0)) {
    content = filtered ? { kind: 'empty', filtered, shared: [] } : { kind: 'no-host' }
    return content
  }
  const { shared, groups } = splitSharedFailures(groupsOf(lists, copies))
  const nothing = groups.every((group) => group.rows.length === 0 && group.failures.length === 0)
  content = nothing ? { kind: 'empty', filtered, shared } : { kind: 'groups', shared, groups }
  return content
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
