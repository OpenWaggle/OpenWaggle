import { useNavigate, useRouterState } from '@tanstack/react-router'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useScheduledTasksNeedAttention } from '@/features/scheduled-tasks'
import { useTodaySpend } from '@/features/usage-cost'
import { cn } from '@/shared/lib/cn'
import {
  isSidebarPageId,
  SIDEBAR_PAGE_LABELS,
  type SidebarPageId,
} from '@/shared/lib/sidebar-pages'
import { Button } from '@/shared/ui/Button'
import { movePageTo, pagePositionAnnouncement } from '../lib/sidebar-page-order'
import type { SidebarSectionLayout } from '../lib/sidebar-section-layout'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import {
  PAGE_ICONS,
  PAGE_ROW_CLASS,
  pageRowLabel,
  type SidebarPageFigures,
  SidebarPageFigure,
} from './SidebarPageParts'
import { SidebarPagesMore } from './SidebarPagesMore'

const PAGE_PATH_PREFIX = '/pages/'
/** A custom type, so a Pinned row or selected text dragged over a page row is never read as a move. */
const SIDEBAR_PAGE_DRAG_TYPE = 'application/x-openwaggle-sidebar-page'

/** The page the main area shows, when it shows one. */
function sidebarPageFromPathname(pathname: string) {
  if (!pathname.startsWith(PAGE_PATH_PREFIX)) return null
  const id = pathname.slice(PAGE_PATH_PREFIX.length).split('/')[0] ?? ''
  return isSidebarPageId(id) ? id : null
}

/**
 * The Pages section (ADR 0090, decisions 3, 4, 7 and 9): a row per Sidebar page in the person's
 * order, the first ones shown and the rest behind More. How many show is the section layout's
 * call, so a short window moves rows into More without touching the order. A page opens in the
 * main area beside the sidebar, and its row is marked as the current page. A shown row is dragged,
 * or moved with Alt+ArrowUp and Alt+ArrowDown, to a new place among the shown rows; the rows
 * behind More are ordered from "Arrange pages…".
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
  const [announcement, setAnnouncement] = useState('')
  const shown = pageOrder.slice(0, layout.pagesShown)
  const rest = pageOrder.slice(layout.pagesShown)

  function open(page: SidebarPageId) {
    void navigate({ to: '/pages/$page', params: { page } })
  }

  /** Rows are keyed by page, so a moved row keeps its node and, moved from the keyboard, focus. */
  function move(page: SidebarPageId, index: number) {
    const next = movePageTo(pageOrder, page, index)
    setPageOrder(next)
    setAnnouncement(pagePositionAnnouncement(next, page))
  }

  return (
    <section aria-label="Pages" data-qa="sidebar-pages" className="shrink-0">
      <Button
        variant="unstyled"
        type="button"
        aria-expanded={!layout.pagesFolded}
        aria-controls={listId}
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
                place={{ index, count: shown.length }}
                active={page === activePage}
                figures={figures}
                onOpen={() => open(page)}
                onMove={move}
              />
            </li>
          ))}
          {layout.pagesMore ? (
            <li>
              <SidebarPagesMore
                pages={rest}
                activePage={activePage}
                figures={figures}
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
 * One shown page row. It drags as the Pinned rows do: native drag and drop under a custom type,
 * feedback written to the node rather than through state (a re-render of the dragged node cancels
 * the drag), and the drop line on the row it lands on. Alt+ArrowUp and Alt+ArrowDown are the same
 * move from the keyboard. A press that became a drag never opens the page.
 */
function SidebarPageRow({
  page,
  place,
  active,
  figures,
  onOpen,
  onMove,
}: {
  readonly page: SidebarPageId
  /** Where the row sits among the shown rows, and how many are shown. */
  readonly place: { readonly index: number; readonly count: number }
  readonly active: boolean
  readonly figures: SidebarPageFigures
  readonly onOpen: () => void
  readonly onMove: (page: SidebarPageId, index: number) => void
}) {
  const Icon = PAGE_ICONS[page]
  // Set by a drag, cleared by the next press or key: Chromium sends no click after a drag, and this
  // keeps it that way should one arrive.
  const dragged = useRef(false)

  function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    // A key press is a new gesture too: Enter after an earlier drag must open the page.
    dragged.current = false
    if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const target = place.index + (event.key === 'ArrowUp' ? -1 : 1)
    if (target < 0 || target >= place.count) return
    onMove(page, target)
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
      draggable
      onPointerDown={() => {
        dragged.current = false
      }}
      onClick={() => {
        if (dragged.current) {
          dragged.current = false
          return
        }
        onOpen()
      }}
      onKeyDown={onKeyDown}
      onDragStart={(event) => {
        dragged.current = true
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(SIDEBAR_PAGE_DRAG_TYPE, page)
        event.currentTarget.setAttribute('data-dragging', 'true')
      }}
      onDragEnd={(event) => {
        event.currentTarget.removeAttribute('data-dragging')
        event.currentTarget.removeAttribute('data-drop-target')
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(SIDEBAR_PAGE_DRAG_TYPE)) return
        event.preventDefault()
        event.currentTarget.setAttribute('data-drop-target', 'true')
      }}
      onDragLeave={(event) => {
        event.currentTarget.removeAttribute('data-drop-target')
      }}
      onDrop={(event) => {
        event.currentTarget.removeAttribute('data-drop-target')
        const source = event.dataTransfer.getData(SIDEBAR_PAGE_DRAG_TYPE)
        if (!isSidebarPageId(source)) return
        event.preventDefault()
        if (source !== page) onMove(source, place.index)
      }}
      className={cn(
        PAGE_ROW_CLASS,
        'transition-opacity data-[dragging=true]:opacity-40',
        'data-[drop-target=true]:shadow-[inset_0_2px_0_var(--color-accent)]',
        active && 'bg-bg-active text-text-primary hover:bg-bg-active',
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
      <span className="min-w-0 truncate">{SIDEBAR_PAGE_LABELS[page]}</span>
      <SidebarPageFigure page={page} figures={figures} />
    </Button>
  )
}
