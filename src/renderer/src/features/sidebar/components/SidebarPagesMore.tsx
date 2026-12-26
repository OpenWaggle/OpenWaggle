import { ListOrdered, MoreHorizontal } from 'lucide-react'
import { lazy, type RefObject, Suspense, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { PullRequestsSidebarFigure } from '@/features/pull-requests'
import { usePrefetchUsageCostPage } from '@/features/usage-cost'
import { cn } from '@/shared/lib/cn'
import { SIDEBAR_PAGE_LABELS, type SidebarPageId } from '@/shared/lib/sidebar-pages'
import { SIDEBAR_PAGE_ICONS } from '@/shared/lib/sidebar-page-icons'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import type { SidebarPageDrag } from '../hooks/useSidebarPageDrag'
import { useSidebarViewStore } from '../state/sidebar-view-store'
import {
  PAGE_DRAG_CLASS,
  PAGE_ROW_CLASS,
  PageAttentionDot,
  pageRowLabel,
  type SidebarPageFigures,
  SidebarPageFigure,
} from './SidebarPageParts'

/** Arrange pages loads on first use; opening the More menu starts the load, so it is there in time. */
const loadArrangePagesDialog = () => import('./SidebarArrangePagesDialog')
const LazyArrangePagesDialog = lazy(() =>
  loadArrangePagesDialog().then((module) => ({ default: module.SidebarArrangePagesDialog })),
)

/** The dialog over the whole window. It gets the order as props: see `SidebarArrangePagesDialog`. */
function ArrangePagesPortal({
  onClose,
  returnFocusTo,
}: {
  readonly onClose: () => void
  readonly returnFocusTo: RefObject<HTMLElement | null>
}) {
  const pageOrder = useSidebarViewStore((state) => state.pageOrder)
  const setPageOrder = useSidebarViewStore((state) => state.setPageOrder)
  return createPortal(
    <Suspense fallback={null}>
      <LazyArrangePagesDialog
        pageOrder={pageOrder}
        setPageOrder={setPageOrder}
        onClose={onClose}
        returnFocusTo={returnFocusTo}
      />
    </Suspense>,
    document.body,
  )
}

function moreRowLabel(pages: readonly SidebarPageId[], figures: SidebarPageFigures) {
  const label = `More pages, ${String(pages.length)}`
  return moreHoldsAttention(pages, figures) ? `${label}, Scheduled tasks needs attention` : label
}

function moreHoldsAttention(pages: readonly SidebarPageId[], figures: SidebarPageFigures) {
  return figures.scheduledNeedsAttention && pages.includes('scheduled')
}

/** The More row's end: the dot and the review figure of pages behind it, then their count. */
function MoreRowFigures({
  pages,
  figures,
  reviewFigureId,
}: {
  readonly pages: readonly SidebarPageId[]
  readonly figures: SidebarPageFigures
  readonly reviewFigureId: string
}) {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      {moreHoldsAttention(pages, figures) ? <PageAttentionDot /> : null}
      {pages.includes('pull-requests') ? (
        <span id={reviewFigureId} className="flex">
          <PullRequestsSidebarFigure glyph />
        </span>
      ) : null}
      <span className="text-xs text-text-muted tabular-nums">{pages.length}</span>
    </span>
  )
}

/**
 * The More row: the count of the pages it holds, and a menu that opens them and ends with
 * "Arrange pages…" (ADR 0093, decision 4). A page in the menu keeps its figure, and the row shows
 * the attention dot while Scheduled tasks sits behind it, and the review figure while Pull requests
 * does, so folding rows into More never hides that something needs the person.
 *
 * A shown row dropped on the More row goes behind More, first. A page item drags out onto a shown
 * row: the menu stays open while it is dragged (a drag sends no press for the menu's press-outside
 * close to see) and closes when the drag ends, dropped or not.
 */
export function SidebarPagesMore({
  pages,
  activePage,
  figures,
  drag,
  triggerRef,
  onOpen,
}: {
  readonly pages: readonly SidebarPageId[]
  readonly activePage: SidebarPageId | null
  readonly figures: SidebarPageFigures
  readonly drag: SidebarPageDrag
  /** The More row, which a keyboard move into More focuses. */
  readonly triggerRef: RefObject<HTMLButtonElement | null>
  readonly onOpen: (page: SidebarPageId) => void
}) {
  const [menuOpen, setMenuOpenState] = useState(false)
  const [arranging, setArranging] = useState(false)
  const setMenuOpen = (open: boolean) => {
    if (open) void loadArrangePagesDialog()
    setMenuOpenState(open)
  }
  const holdsActive = activePage !== null && pages.includes(activePage)
  const reviewFigureId = useId()
  const holdsReview = pages.includes('pull-requests')
  // Pointing at Usage & Cost starts its scan, so the page opens on numbers.
  const prefetchUsage = usePrefetchUsageCostPage()

  return (
    <>
      <Popover
        open={menuOpen}
        onOpenChange={setMenuOpen}
        placement="bottom-start"
        className="min-w-49 py-1"
        role="menu"
        ariaLabel="More pages"
        trigger={
          <Button
            ref={triggerRef}
            variant="row"
            size="none"
            radius="md"
            aria-label={moreRowLabel(pages, figures)}
            // The name stays the pages it holds; the review figure, when it shows, describes it.
            aria-describedby={holdsReview ? reviewFigureId : undefined}
            data-qa="sidebar-pages-more"
            {...drag.more}
            onClick={() => setMenuOpen(!menuOpen)}
            className={cn(
              PAGE_ROW_CLASS,
              'data-[drop-target=into]:bg-bg-hover data-[drop-target=into]:shadow-[inset_0_0_0_1px_var(--color-accent)]',
              holdsActive && 'text-text-primary',
            )}
          >
            <MoreHorizontal aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
            <span>More</span>
            <MoreRowFigures pages={pages} figures={figures} reviewFigureId={reviewFigureId} />
          </Button>
        }
      >
        {pages.map((page) => {
          const Icon = SIDEBAR_PAGE_ICONS[page]
          return (
            <Button
              key={page}
              variant="row"
              size="xs"
              radius="none"
              role="menuitem"
              aria-label={pageRowLabel(page, figures)}
              aria-current={page === activePage ? 'page' : undefined}
              data-page={page}
              {...drag.source(page, 'more', () => setMenuOpen(false))}
              onClick={(event) => {
                if (drag.consumeClick(event)) return
                setMenuOpen(false)
                onOpen(page)
              }}
              onPointerEnter={page === 'usage' ? prefetchUsage : undefined}
              onFocus={page === 'usage' ? prefetchUsage : undefined}
              className={cn(
                'gap-2 px-3 text-xs',
                PAGE_DRAG_CLASS,
                page === activePage && 'text-accent',
              )}
            >
              <Icon aria-hidden="true" className="size-3 shrink-0" />
              <span className="flex-1">{SIDEBAR_PAGE_LABELS[page]}</span>
              <SidebarPageFigure page={page} figures={figures} />
            </Button>
          )
        })}
        <hr className="my-1 border-border-light" />
        <Button
          variant="row"
          size="xs"
          radius="none"
          role="menuitem"
          data-qa="sidebar-arrange-pages-item"
          onClick={() => {
            setMenuOpen(false)
            setArranging(true)
          }}
          className="gap-2 px-3 text-xs"
        >
          <ListOrdered aria-hidden="true" className="size-3 shrink-0" />
          <span className="flex-1">Arrange pages…</span>
        </Button>
      </Popover>
      {arranging ? (
        <ArrangePagesPortal onClose={() => setArranging(false)} returnFocusTo={triggerRef} />
      ) : null}
    </>
  )
}
