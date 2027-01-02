import { useId, useState } from 'react'
import { useReadHostPageUrls } from '@/queries/change-request-page'
import { listQuery, type PullRequestLists } from '../hooks/usePullRequestLists'
import { useRowFocusKept } from '../hooks/useRowFocusKept'
import { useRowsLinkedSessions } from '../hooks/useRowsLinkedSessions'
import {
  cachedListReadAt,
  pendingListHosts,
  type PullRequestListContent,
  pullRequestListContent,
  staleListReadAt,
} from '../lib/pull-request-list-content'
import {
  groupCountLabel,
  groupCountWords,
  type PullRequestGroup,
  OTHER_GROUP_HINT,
  type PullRequestListTab,
  type PullRequestListView,
  PULL_REQUEST_GROUP_LABELS,
} from '../lib/pull-request-list-model'
import { hasFilters } from '../lib/pull-request-filters'
import { normalizedSearch, rowMatchesSearch } from '../lib/pull-request-search'
import { rowKeys, rowUrls } from '../lib/pull-request-synced-rows'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'
import { PullRequestHostFailureRow } from './PullRequestHostFailure'
import { type OpenedHostPages, PullRequestHostMore, type ShownAbove } from './PullRequestHostPages'
import { PullRequestRow } from './PullRequestRow'
import {
  HostLoadingNotice,
  ListReadError,
  NoHostConnected,
  NothingToList,
  PullRequestRowSkeletons,
  RefreshingListNotice,
  StaleListNotice,
} from './PullRequestsListStates'
import { moveBetweenRows, type PullRequestRowsFocus, rowsFocus } from './pull-request-rows-focus'

/** Rows the first read shows while it runs: about a screenful of a short window. */
const FIRST_READ_SKELETON_ROWS = 6
/** Compact placeholder rows for a group still loading while sibling groups already show rows. */
const PENDING_GROUP_SKELETON_ROWS = 2

function PullRequestGroupSection({
  group,
  headed,
  filters,
  focus,
  pages,
  shown,
  onRetry,
}: {
  readonly group: PullRequestGroup
  /** "All" heads each view's group; a tab of one view needs no heading. */
  readonly headed: boolean
  readonly filters: PullRequestLists['filters']
  readonly focus: PullRequestRowsFocus
  readonly pages: OpenedHostPages
  /** What this group's later pages leave out: every first page and the groups above's later pages. */
  readonly shown: ShownAbove
  readonly onRetry: () => void
}) {
  const headingId = useId()
  // "Other" names no tab, so its tooltip, also its accessible description, says what it holds.
  const hint = group.view === 'involved' ? OTHER_GROUP_HINT : undefined
  const query = listQuery(group.view, filters)
  // One read per group keeps each under the 100 requests a read of linked Sessions takes.
  const linkedOf = useRowsLinkedSessions(group.rows)
  const keys = rowKeys(group.rows)
  const empty = group.rows.length === 0 && group.failures.length === 0 && group.more.length === 0
  // "Other" shows only when it holds something or has more to read; the two named groups say
  // when they are empty.
  if (empty && group.view === 'involved') return null
  return (
    <section aria-labelledby={headed ? headingId : undefined} className="pb-2">
      {headed ? (
        <h3
          id={headingId}
          title={hint}
          className="sticky top-0 z-10 flex items-center gap-2 bg-bg px-2.5 pt-3 pb-1 text-xs font-semibold tracking-wider text-text-tertiary uppercase"
        >
          {PULL_REQUEST_GROUP_LABELS[group.view]}
          {/* Drawn as "Other 1"; heard as "Other, 1 request", not "Other1". */}
          <span aria-hidden="true" className="font-normal tabular-nums">
            {groupCountLabel(group)}
          </span>
          <span className="sr-only">{groupCountWords(group)}</span>
        </h3>
      ) : null}
      {headed && empty ? (
        <p className="px-2.5 py-2 text-xs text-text-tertiary">Nothing here.</p>
      ) : null}
      <ul>
        {group.rows.map((row, index) => (
          <li key={keys[index] ?? row.url}>
            <PullRequestRow row={row} {...focus.rowProps(rowUrls(row))} linked={linkedOf(row)} />
          </li>
        ))}
      </ul>
      {group.failures.map((failure) => (
        <PullRequestHostFailureRow key={failure.host} entry={failure} onRetry={onRetry} />
      ))}
      {group.more.map((more) => (
        <PullRequestHostMore
          key={more.host}
          query={query}
          host={more.host}
          cursor={more.cursor}
          named={group.more.length > 1}
          focus={focus}
          pages={pages}
          above={shown}
        />
      ))}
    </section>
  )
}

function ListStateOverlay({
  content,
  tab,
  filtered,
  staleSince,
  onClearFilters,
  onRetry,
}: {
  readonly content: PullRequestListContent
  readonly tab: PullRequestListTab
  readonly filtered: boolean
  readonly staleSince: number | null
  readonly onClearFilters: () => void
  readonly onRetry: () => void
}) {
  if (content.kind === 'loading') return <PullRequestRowSkeletons rows={FIRST_READ_SKELETON_ROWS} />
  if (content.kind === 'error') return <ListReadError error={content.error} onRetry={onRetry} />
  if (content.kind === 'no-host') return <NoHostConnected />
  const shared = content.shared
  return (
    <>
      {staleSince !== null ? <StaleListNotice readAt={staleSince} onRetry={onRetry} /> : null}
      {shared.map((failure) => (
        <PullRequestHostFailureRow key={failure.host} entry={failure} onRetry={onRetry} />
      ))}
      {content.kind === 'empty' ? (
        <NothingToList tab={tab} filtered={filtered} onClearFilters={onClearFilters} />
      ) : null}
    </>
  )
}

function PendingGroupSections({ views }: { readonly views: readonly PullRequestListView[] }) {
  return (
    <>
      {views.map((view) => (
        <section key={view} aria-label={PULL_REQUEST_GROUP_LABELS[view]} className="pb-2">
          <h3 className="sticky top-0 z-10 flex items-center gap-2 bg-bg px-2.5 pt-3 pb-1 text-xs font-semibold tracking-wider text-text-tertiary uppercase">
            {PULL_REQUEST_GROUP_LABELS[view]}
          </h3>
          <PullRequestRowSkeletons rows={PENDING_GROUP_SKELETON_ROWS} />
        </section>
      ))}
    </>
  )
}

/**
 * The list under the tabs (stories 35 to 37): "All" groups what waits on the person's review and
 * what is theirs, each tab of one view lists that view, and every host's part sits beside the
 * others. The list scrolls on its own, so its position stays while the detail changes.
 */
export function PullRequestsList({
  lists,
  selected,
  pages,
  panelId,
  tabId,
  onOpen,
}: {
  readonly lists: PullRequestLists
  readonly selected: string | null
  /** The later pages shown, kept by the page: the list mounts again on each tab. */
  readonly pages: OpenedHostPages
  readonly panelId: string
  readonly tabId: string
  readonly onOpen: (url: string) => void
}) {
  const tab: PullRequestListTab = usePullRequestsViewStore((state) => state.tab)
  const clearFilters = usePullRequestsViewStore((state) => state.clearFilters)
  const search = usePullRequestsViewStore((state) => state.search)
  const setSearch = usePullRequestsViewStore((state) => state.setSearch)
  const [focused, setFocused] = useState<string | null>(null)
  const filtered = hasFilters(lists.choice) || normalizedSearch(search) !== ''
  const reads = { 'review-requested': lists.review, mine: lists.mine, involved: lists.involved }
  const { copies } = lists
  const content = pullRequestListContent(tab, reads, filtered, copies, search)
  const staleSince = staleListReadAt(tab, reads)
  const cachedSince = cachedListReadAt(tab, reads)
  const pendingHosts = pendingListHosts(tab, reads)
  const groups = content.kind === 'groups' ? content.groups : []
  const urls = groups.flatMap((group) => group.rows.flatMap(rowUrls))
  const laterPages = useReadHostPageUrls(
    groups.map((group) => listQuery(group.view, lists.filters)),
    pages.has,
    (row) => rowMatchesSearch(row, search),
  )
  // What a group's later pages leave out: every first page, and the later pages of groups above.
  const hiddenFrom = groups.map(
    (_group, index) => new Set([...urls, ...laterPages.slice(0, index).flat()]),
  )
  // The tab stop may be on a later page: a row shown anywhere in the list keeps it.
  const shownUrls = new Set([...urls, ...laterPages.flat()])
  const tabStop = [focused, selected].find((url) => url !== null && shownUrls.has(url)) ?? urls[0]
  const focus = rowsFocus({
    selected,
    tabStop: tabStop ?? null,
    onOpen,
    onFocus: setFocused,
  })
  // One word per row, with its copies' addresses, so rows joining or parting change it.
  const rowsShown = groups.flatMap((group) => group.rows.map((row) => rowUrls(row).join('+')))
  const panel = useRowFocusKept(focused, [...rowsShown, ...laterPages.flat()].join(' '))
  const showRefreshing =
    content.kind !== 'loading' &&
    content.kind !== 'error' &&
    staleSince === null &&
    cachedSince !== null

  return (
    <div
      ref={panel}
      id={panelId}
      role="tabpanel"
      aria-labelledby={tabId}
      aria-busy={content.kind === 'loading'}
      onKeyDown={moveBetweenRows}
      className="@container/pr-list flex min-h-0 flex-1 flex-col"
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-3">
        <ListStateOverlay
          content={content}
          tab={tab}
          filtered={filtered}
          staleSince={staleSince}
          onClearFilters={() => {
            clearFilters()
            setSearch('')
          }}
          onRetry={lists.refresh}
        />
        {groups.map((group, index) => (
          <PullRequestGroupSection
            key={group.view}
            group={group}
            headed={tab === 'all'}
            filters={lists.filters}
            focus={focus}
            pages={pages}
            shown={{ urls: hiddenFrom[index] ?? new Set(urls), copies }}
            onRetry={lists.refresh}
          />
        ))}
        {content.kind === 'groups' && tab === 'all' ? (
          <PendingGroupSections views={content.pendingViews} />
        ) : null}
        {content.kind !== 'loading' ? <HostLoadingNotice hosts={pendingHosts} /> : null}
      </div>
      {showRefreshing ? <RefreshingListNotice readAt={cachedSince} /> : null}
    </div>
  )
}
