import { useNavigate, useRouterState } from '@tanstack/react-router'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { usePullRequestsPagePrefetchIntent } from '@/features/pull-requests'
import { useScheduledTasksNeedAttention } from '@/features/scheduled-tasks'
import { usePrefetchUsageCostPage, useTodaySpend } from '@/features/usage-cost'
import { cn } from '@/shared/lib/cn'
import {
  isSidebarPageId,
  SIDEBAR_PAGE_LABELS,
  type SidebarPageId,
} from '@/shared/lib/sidebar-pages'
import { SIDEBAR_PAGE_ICONS } from '@/shared/lib/sidebar-page-icons'
import { Button } from '@/shared/ui/Button'
import { type SidebarPageDrag, useSidebarPageDrag } from '../hooks/useSidebarPageDrag'
import { movePageTo, pagePositionAnnouncement } from '../lib/sidebar-page-order'
import type { SidebarSectionLayout } from '../lib/sidebar-section-layout'
import { closeMobileSidebarSheet } from '../lib/sidebar-width'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import {
  PAGE_DRAG_CLASS,
  PAGE_ROW_CLASS,
  pageRowLabel,
  type SidebarPageFigures,
  SidebarPageFigure,
} from './SidebarPageParts'
import { SidebarPagesMore } from './SidebarPagesMore'

const PAGE_PATH_PREFIX = '/pages/'

/** The page the main area shows, when it shows one. */
function sidebarPageFromPathname(pathname: string) {
  if (!pathname.startsWith(PAGE_PATH_PREFIX)) return null
  const id = pathname.slice(PAGE_PATH_PREFIX.length).split('/')[0] ?? ''
  return isSidebarPageId(id) ? id : null
}

/**
 * The Pages section (ADR 0093, decisions 3, 4, 7 and 9): a row per Sidebar page in the person's
 * order, the first ones shown and the rest behind More. How many show is the section layout's
 * call, so a short window moves rows into More without touching the order. A page opens in the
 * main area beside the sidebar, and its row is marked as the current page.
 *
 * A row is dragged among the shown rows or onto More, and a More item onto a shown row
 * (`useSidebarPageDrag`). From the keyboard, Alt+ArrowUp and Alt+ArrowDown move a shown row, and
 * Alt+ArrowDown on the last one moves it behind More; a page leaves More from "Arrange pages…".
 */
export function SidebarPagesSection({ layout }: { readonly layout: SidebarSectionLayout }) {
  const pageOrder = useSidebarViewStore((state) => state.pageOrder)
  const setPageOrder = useSidebarViewStore((state) => state.setPageOrder)
  const personFolded = useSidebarViewStore((state) => state.pagesFolded)
  const setPagesFolded = useSidebarViewStore((state) => state.setPagesFolded)
  // The sidebar's only reads of the two figures (decision 7): the spend query scans on the Host.
  const figures: SidebarPageFigures = {
    todaySpend: useTodaySpend(),
    scheduledNeedsAttention: useScheduledTasksNeedAttention(),
  }
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const activePage = sidebarPageFromPathname(pathname)
  const listId = useId()
  const moreRef = useRef<HTMLButtonElement>(null)
  const [announcement, setAnnouncement] = useState('')
  const shown = pageOrder.slice(0, layout.pagesShown)
  const rest = pageOrder.slice(layout.pagesShown)

  function open(page: SidebarPageId) {
    closeMobileSidebarSheet()
    void navigate({ to: '/pages/$page', params: { page } })
  }

  /** Rows are keyed by page, so a row moved among the shown rows keeps its node and its focus. */
  function move(page: SidebarPageId, index: number) {
    const next = movePageTo(pageOrder, page, index)
    setPageOrder(next)
    const position = pagePositionAnnouncement(next, page)
    setAnnouncement(next.indexOf(page) >= layout.pagesShown ? `${position}, in More` : position)
  }

  const drag = useSidebarPageDrag({ pageOrder, shownCount: layout.pagesShown, onMove: move })

  /** A keyboard move: among the shown rows, or from the last one to behind More. */
  function moveByKeyboard(page: SidebarPageId, index: number) {
    if (index < 0 || index > shown.length) return
    if (index < shown.length) {
      move(page, index)
      return
    }
    if (!layout.pagesMore) return
    // The row leaves the list, so focus goes to where the page went.
    moreRef.current?.focus()
    move(page, index)
  }

  return (
    <section aria-label="Pages" data-qa="sidebar-pages" className="shrink-0">
      <Button
        variant="unstyled"
        type="button"
        aria-expanded={!layout.pagesFolded}
        aria-controls={layout.pagesFolded ? undefined : listId}
        data-qa="sidebar-section-head"
        onClick={() => setPagesFolded(!personFolded)}
        className="flex h-6.5 w-full items-center gap-1.5 px-3.5 font-semibold text-xs text-text-tertiary uppercase tracking-wider hover:text-text-secondary"
      >
        <span>Pages</span>
        {layout.pagesFolded ? (
          <ChevronRight aria-hidden="true" className="size-3" />
        ) : (
          <ChevronDown aria-hidden="true" className="size-3" />
        )}
      </Button>
      {layout.pagesFolded ? null : (
        <ul id={listId} className="px-1.5">
          {shown.map((page, index) => (
            <li key={page}>
              <SidebarPageRow
                page={page}
                index={index}
                active={page === activePage}
                figures={figures}
                drag={drag}
                onOpen={() => open(page)}
                onKeyboardMove={(target) => moveByKeyboard(page, target)}
              />
            </li>
          ))}
          {layout.pagesMore ? (
            <li>
              <SidebarPagesMore
                pages={rest}
                activePage={activePage}
                figures={figures}
                drag={drag}
                triggerRef={moreRef}
                onOpen={open}
              />
            </li>
          ) : null}
        </ul>
      )}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </p>
    </section>
  )
}

/**
 * One shown page row: a drag source and a drop target (`useSidebarPageDrag`), whose drop line sits
 * on the edge the page lands on. Alt+ArrowUp and Alt+ArrowDown are the same move from the keyboard.
 * A press that became a drag never opens the page.
 */
function SidebarPageRow({
  page,
  index,
  active,
  figures,
  drag,
  onOpen,
  onKeyboardMove,
}: {
  readonly page: SidebarPageId
  /** Where the row sits among the shown rows. */
  readonly index: number
  readonly active: boolean
  readonly figures: SidebarPageFigures
  readonly drag: SidebarPageDrag
  readonly onOpen: () => void
  readonly onKeyboardMove: (index: number) => void
}) {
  const Icon = SIDEBAR_PAGE_ICONS[page]
  // Pointing at Usage & Cost starts its scan; resting on Pull requests preloads chunks & lists.
  const prefetchUsage = usePrefetchUsageCostPage()
  const prefetchPullRequests = usePullRequestsPagePrefetchIntent()
  const prefetchHandlers =
    page === 'usage'
      ? { onPointerEnter: prefetchUsage, onFocus: prefetchUsage }
      : page === 'pull-requests'
        ? prefetchPullRequests
        : {}

  function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    onKeyboardMove(index + (event.key === 'ArrowUp' ? -1 : 1))
  }

  return (
    <Button
      variant="row"
      size="none"
      radius="md"
      aria-current={active ? 'page' : undefined}
      aria-label={pageRowLabel(page, figures)}
      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      data-qa="sidebar-page-row"
      data-page={page}
      {...drag.source(page, 'shown')}
      {...drag.row(page, index)}
      onClick={(event) => {
        if (!drag.consumeClick(event)) onOpen()
      }}
      onKeyDown={onKeyDown}
      {...prefetchHandlers}
      className={cn(
        PAGE_ROW_CLASS,
        PAGE_DRAG_CLASS,
        'data-[drop-target=before]:shadow-[inset_0_2px_0_var(--color-accent)]',
        'data-[drop-target=after]:shadow-[inset_0_-2px_0_var(--color-accent)]',
        active && 'bg-bg-active text-text-primary hover:bg-bg-active',
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
      <span className="min-w-0 truncate">{SIDEBAR_PAGE_LABELS[page]}</span>
      <SidebarPageFigure page={page} figures={figures} />
    </Button>
  )
}
