import { GitPullRequest } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { isEscapeOutsideTextEntry, useEscapeHotkey } from '@/shared/hooks/useEscapeHotkey'
import { cn } from '@/shared/lib/cn'
import { usePageLayout } from '../hooks/usePageLayout'
import { usePullRequestLists } from '../hooks/usePullRequestLists'
import { usePullRequestSelection } from '../hooks/usePullRequestSelection'
import { useShownCopies } from '../hooks/useShownCopies'
import { usePullRequestsViewStore } from '../state/pull-requests-view-store'
import { ChangeRequestDetailSlot } from './ChangeRequestDetailSlot'
import { PullRequestSavedViews } from './PullRequestSavedViews'
import { PullRequestsFilterBar } from './PullRequestsFilterBar'
import { PullRequestsHeaderControls } from './PullRequestsHeaderControls'
import type { OpenedHostPages } from './PullRequestHostPages'
import { PullRequestsList } from './PullRequestsList'
import { PullRequestsViewTabs } from './PullRequestsViewTabs'
import { focusRowOf } from './pull-request-rows-focus'

function NothingOpen() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <GitPullRequest aria-hidden="true" className="size-6 text-text-tertiary" />
      <p className="max-w-xs text-xs text-text-tertiary">Choose a request to read it here.</p>
    </div>
  )
}

/** Focus is nowhere, or still in the detail that closed. */
function focusLeftWith(detail: HTMLElement | null) {
  const focused = document.activeElement
  return focused === null || focused === document.body || Boolean(detail?.contains(focused))
}

/** Open menus, listboxes and popovers close on their own Escape; the request stays. */
const OWN_ESCAPE = '[role="menu"], [role="listbox"], [role="dialog"]'

/**
 * Escape leaves the request only from outside a text field and an open menu: a field keeps its own
 * Escape (a composer cancels, a filter clears) and what was typed in it, which leaving would lose.
 */
function leavesRequest(event: KeyboardEvent) {
  if (!isEscapeOutsideTextEntry(event)) return false
  const target = event.target
  return !(target instanceof Element && target.closest(OWN_ESCAPE) !== null)
}

/**
 * The Pull requests page (glossary: Change requests page; issue #702, stories 34 to 38 and 45):
 * the list beside the open request's detail. On a narrow page one shows at a time: a request opens
 * over the list, and Back or Escape returns to the list, on the row it came from. The open
 * request lives in the page's link, so a link and Back reopen it. The list can be hidden beside a
 * request to give the detail the width (story 38).
 */
export function PullRequestsPage() {
  const [openPages, setOpenPages] = useState<ReadonlySet<string>>(() => new Set())
  const pages: OpenedHostPages = {
    has: (id) => openPages.has(id),
    open: (id) => setOpenPages((opened) => new Set([...opened, id])),
  }
  const lists = usePullRequestLists(pages.has)
  const { selected, open, openCopy, close } = usePullRequestSelection()
  const copies = useShownCopies(lists, selected)
  const { ref, layout } = usePageLayout()
  const [listHidden, setListHidden] = useState(false)
  const tab = usePullRequestsViewStore((state) => state.tab)
  const idPrefix = useId()
  const listRef = useRef<HTMLElement>(null)
  const detailRef = useRef<HTMLElement>(null)
  // The request the page showed last, whose row takes focus when it closes.
  const shownRequest = useRef<string | null>(null)
  const narrow = layout === 'narrow'
  const showList = narrow ? selected === null : !listHidden || selected === null
  const showDetail = !narrow || selected !== null

  function closeDetail() {
    close()
  }

  /** A row, or its "+" control: the open request's other copy keeps the tab, as the switch does. */
  function openRow(url: string) {
    if (copies?.other.url === url || copies?.opened.url === url) {
      openCopy(url)
    } else {
      open(url)
    }
  }

  useEscapeHotkey(closeDetail, {
    enabled: narrow && selected !== null,
    shouldHandle: leavesRequest,
  })

  // Focus follows the switch on a narrow page: into the request, and back to its row on close,
  // however it closed (Back to the list, Escape, the browser's Back), unless the person moved it.
  useEffect(() => {
    const previous = shownRequest.current
    shownRequest.current = selected
    if (selected === null) {
      if (previous !== null && focusLeftWith(detailRef.current)) {
        focusRowOf(listRef.current, previous)
      }
      return
    }
    if (narrow && !detailRef.current?.contains(document.activeElement)) detailRef.current?.focus()
  }, [selected, narrow])

  return (
    <div ref={ref} data-layout={layout} className="flex min-h-0 min-w-0 flex-1 bg-bg">
      <PullRequestsHeaderControls lists={lists} selected={selected} />
      <section
        ref={listRef}
        aria-label="Pull requests"
        hidden={!showList}
        className={cn(
          'flex min-h-0 min-w-0 flex-col',
          narrow ? 'flex-1' : 'shrink-0 border-r border-border',
          layout === 'beside' && 'w-80',
          layout === 'wide' && 'w-96',
        )}
      >
        <PullRequestsViewTabs lists={lists} idPrefix={idPrefix} />
        <PullRequestSavedViews />
        <PullRequestsFilterBar lists={lists} />
        <PullRequestsList
          key={tab}
          lists={lists}
          selected={selected}
          pages={pages}
          panelId={`${idPrefix}-panel`}
          tabId={`${idPrefix}-tab-${tab}`}
          onOpen={openRow}
        />
      </section>
      <section
        ref={detailRef}
        aria-label="Request"
        tabIndex={-1}
        hidden={!showDetail}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        {selected === null ? (
          <NothingOpen />
        ) : (
          <ChangeRequestDetailSlot
            url={selected}
            onClose={closeDetail}
            listHidden={!showList}
            // A narrow page shows the list instead of the request, so the list's control goes back.
            onToggleList={narrow ? null : () => setListHidden(!listHidden)}
            copies={copies}
            onOpenCopy={openCopy}
          />
        )}
      </section>
    </div>
  )
}
