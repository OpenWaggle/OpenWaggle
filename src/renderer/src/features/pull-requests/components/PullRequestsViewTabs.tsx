import type { KeyboardEvent } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { PullRequestLists } from '../hooks/usePullRequestLists'
import {
  groupCountLabel,
  groupCountWords,
  groupOf,
  PULL_REQUEST_LIST_TABS,
  PULL_REQUEST_TAB_LABELS,
  type PullRequestGroup,
  type PullRequestListTab,
} from '../lib/pull-request-list-model'
import { pullRequestListContent } from '../lib/pull-request-list-content'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'
import { PullRequestSavedViews } from './PullRequestSavedViews'
import { PullRequestSaveView } from './PullRequestSaveView'

const TAB_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End'])

/** Left and Right move to the previous and next tab, wrapping; Home and End to the ends. */
function moveBetweenTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  if (!TAB_KEYS.has(event.key)) return
  event.preventDefault()
  const count = PULL_REQUEST_LIST_TABS.length
  const step = event.key === 'ArrowRight' ? 1 : -1
  const ends: Readonly<Record<string, number>> = { Home: 0, End: count - 1 }
  const next = ends[event.key] ?? (index + step + count) % count
  const tabs = event.currentTarget.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]')
  const target = tabs?.item(next)
  if (target instanceof HTMLButtonElement) {
    target.focus()
    target.click()
  }
}

/**
 * A view's group once it is read, for its count: "Needs my review" counts the requests waiting on
 * the person.
 */
function tabGroup(tab: PullRequestListTab, lists: PullRequestLists) {
  if (tab === 'all') return allOpenGroup(lists)
  const read = tab === 'mine' ? lists.mine : lists.review
  // A synced request counts once.
  return read.result === null ? null : groupOf(tab, read.result, new Set(), lists.copies)
}

/** "All open" counts every request its three views show, each once. */
function allOpenGroup(lists: PullRequestLists) {
  const reads = {
    'review-requested': lists.review,
    mine: lists.mine,
    involved: lists.involved,
  }
  const content = pullRequestListContent('all', reads, false, lists.copies)
  if (content.kind !== 'groups') return null
  const all: PullRequestGroup = {
    view: 'involved',
    rows: content.groups.flatMap((group) => group.rows),
    more: content.groups.flatMap((group) => group.more),
    failures: [],
  }
  return all
}

/**
 * The page's views (story 35) as tabs above the list, in the app's tab pattern: one tab stop, the
 * arrow keys move and select. The list below is the selected tab's panel.
 */
export function PullRequestsViewTabs({
  lists,
  idPrefix,
}: {
  readonly lists: PullRequestLists
  readonly idPrefix: string
}) {
  const selected = usePullRequestsViewStore((state) => state.tab)
  const setTab = usePullRequestsViewStore((state) => state.setTab)
  return (
    <div className="@container/pr-tabs flex shrink-0 items-center gap-1 border-b border-border pr-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto px-2 [scrollbar-width:none]">
        <div role="tablist" aria-label="Views" className="flex shrink-0 gap-0.5">
          {PULL_REQUEST_LIST_TABS.map((tab, index) => {
            const group = tabGroup(tab, lists)
            return (
              <Button
                key={tab}
                id={`${idPrefix}-tab-${tab}`}
                variant="unstyled"
                role="tab"
                aria-selected={tab === selected}
                aria-controls={tab === selected ? `${idPrefix}-panel` : undefined}
                tabIndex={tab === selected ? 0 : -1}
                onClick={() => setTab(tab)}
                onKeyDown={(event) => moveBetweenTabs(event, index)}
                className={cn(
                  '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-2 py-2 text-sm whitespace-nowrap',
                  tab === selected
                    ? 'border-accent text-text-primary'
                    : 'border-transparent text-text-tertiary hover:text-text-secondary',
                )}
              >
                {PULL_REQUEST_TAB_LABELS[tab]}
                {/* Drawn as "Mine 1"; heard as "Mine, 1 request", not "Mine1". */}
                {group === null ? null : (
                  <>
                    <span aria-hidden="true" className="text-xs text-text-tertiary tabular-nums">
                      {groupCountLabel(group)}
                    </span>
                    <span className="sr-only">{groupCountWords(group)}</span>
                  </>
                )}
              </Button>
            )
          })}
        </div>
        <PullRequestSavedViews />
      </div>
      <PullRequestSaveView />
    </div>
  )
}
