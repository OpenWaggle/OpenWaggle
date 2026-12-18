import { ListOrdered, MoreHorizontal } from 'lucide-react'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/shared/lib/cn'
import { SIDEBAR_PAGE_LABELS, type SidebarPageId } from '@/shared/lib/sidebar-pages'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'
import { SidebarArrangePagesDialog } from './SidebarArrangePagesDialog'
import {
  PAGE_ICONS,
  PAGE_ROW_CLASS,
  PageAttentionDot,
  pageRowLabel,
  type SidebarPageFigures,
  SidebarPageFigure,
} from './SidebarPageParts'

function moreRowLabel(pages: readonly SidebarPageId[], figures: SidebarPageFigures) {
  const label = `More pages, ${String(pages.length)}`
  return moreHoldsAttention(pages, figures) ? `${label}, Scheduled tasks needs attention` : label
}

function moreHoldsAttention(pages: readonly SidebarPageId[], figures: SidebarPageFigures) {
  return figures.scheduledNeedsAttention && pages.includes('scheduled')
}

/**
 * The More row: the count of the pages it holds, and a menu that opens them and ends with
 * "Arrange pages…" (ADR 0090, decision 4). A page in the menu keeps its figure, and the row shows
 * the attention dot while Scheduled tasks sits behind it, so folding rows into More never hides
 * that something needs the person.
 */
export function SidebarPagesMore({
  pages,
  activePage,
  figures,
  onOpen,
}: {
  readonly pages: readonly SidebarPageId[]
  readonly activePage: SidebarPageId | null
  readonly figures: SidebarPageFigures
  readonly onOpen: (page: SidebarPageId) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [arranging, setArranging] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const holdsActive = activePage !== null && pages.includes(activePage)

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
            data-qa="sidebar-pages-more"
            onClick={() => setMenuOpen(!menuOpen)}
            className={cn(PAGE_ROW_CLASS, holdsActive && 'text-text-primary')}
          >
            <MoreHorizontal aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
            <span>More</span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {moreHoldsAttention(pages, figures) ? <PageAttentionDot /> : null}
              <span className="text-xs text-text-muted tabular-nums">{pages.length}</span>
            </span>
          </Button>
        }
      >
        {pages.map((page) => {
          const Icon = PAGE_ICONS[page]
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
              onClick={() => {
                setMenuOpen(false)
                onOpen(page)
              }}
              className={cn('gap-2 px-3 text-xs', page === activePage && 'text-accent')}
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
      {arranging
        ? createPortal(
            <SidebarArrangePagesDialog
              onClose={() => setArranging(false)}
              returnFocusTo={triggerRef}
            />,
            document.body,
          )
        : null}
    </>
  )
}
