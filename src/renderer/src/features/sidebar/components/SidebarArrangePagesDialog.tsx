import { ArrowDown, ArrowUp } from 'lucide-react'
import { type RefObject, useEffect, useId, useRef, useState } from 'react'
import {
  SIDEBAR_PAGE_IDS,
  SIDEBAR_PAGE_LABELS,
  SIDEBAR_PAGES_SHOWN,
  type SidebarPageId,
} from '@/shared/lib/sidebar-pages'
import { SIDEBAR_PAGE_ICONS } from '@/shared/lib/sidebar-page-icons'
import { Button } from '@/shared/ui/Button'
import { ModalDialog } from '@/shared/ui/ModalDialog'
import { movePageTo, pagePositionAnnouncement } from '../lib/sidebar-page-order'

type MoveDirection = 'up' | 'down'

/**
 * "Arrange pages…" (ADR 0093, decision 4): every page in the person's order, with Move up and Move
 * down for the keyboard and for anyone who does not drag. A move applies at once and keeps focus
 * on the pressed button, or on its opposite when the move disabled it, and is announced politely.
 * The line after the fifth says where the sidebar stops and More begins at full height; a short
 * window moves more into More without changing the order.
 *
 * It loads on first use (`SidebarPagesMore`), so the order comes in as props: reading the sidebar's
 * store here would tie this chunk to the startup modules behind it and split them into more chunks.
 */
export function SidebarArrangePagesDialog({
  pageOrder,
  setPageOrder,
  onClose,
  returnFocusTo,
}: {
  /** Every page in the person's order: the first five show, the rest are behind More. */
  readonly pageOrder: readonly SidebarPageId[]
  readonly setPageOrder: (order: readonly SidebarPageId[]) => void
  readonly onClose: () => void
  /** The More row. The dialog makes the rest of the window inert, so focus returns once it is gone. */
  readonly returnFocusTo: RefObject<HTMLElement | null>
}) {
  const headingId = useId()
  const [announcement, setAnnouncement] = useState('')
  const listRef = useRef<HTMLOListElement>(null)

  useEffect(
    () => () => {
      const origin = returnFocusTo.current
      if (origin?.isConnected) origin.focus()
    },
    [returnFocusTo],
  )

  function move(page: SidebarPageId, direction: MoveDirection) {
    const index = pageOrder.indexOf(page)
    const target = direction === 'up' ? index - 1 : index + 1
    // A move to an end disables the pressed button, which would drop focus: take the other first.
    // Otherwise the row keeps its node (one keyed list), and the pressed button keeps focus.
    if (target === 0 || target === pageOrder.length - 1) {
      listRef.current
        ?.querySelector<HTMLButtonElement>(
          `button[data-page="${page}"][data-move="${direction === 'up' ? 'down' : 'up'}"]`,
        )
        ?.focus()
    }
    const next = movePageTo(pageOrder, page, target)
    setPageOrder(next)
    setAnnouncement(pagePositionAnnouncement(next, page))
  }

  function resetOrder() {
    setPageOrder(SIDEBAR_PAGE_IDS)
    setAnnouncement('Default order restored')
  }

  return (
    <ModalDialog labelledBy={headingId} onClose={onClose} className="max-w-80">
      <div className="flex flex-col gap-3 p-5" data-qa="sidebar-arrange-pages">
        <h2 id={headingId} className="text-sm font-semibold text-text-primary">
          Arrange pages
        </h2>
        <ol ref={listRef} className="flex flex-col">
          {pageOrder.map((page, index) => (
            <ArrangePageRow
              key={page}
              page={page}
              // The line sits in the first row below it, so every row stays one keyed item.
              firstInMore={index === SIDEBAR_PAGES_SHOWN}
              canMoveUp={index > 0}
              canMoveDown={index < pageOrder.length - 1}
              onMove={(direction) => move(page, direction)}
            />
          ))}
        </ol>
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {announcement}
        </p>
        <div className="mt-1 flex justify-between gap-2">
          <Button size="sm" onClick={resetOrder}>
            Reset order
          </Button>
          <Button size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </ModalDialog>
  )
}

function ArrangePageRow({
  page,
  firstInMore,
  canMoveUp,
  canMoveDown,
  onMove,
}: {
  readonly page: SidebarPageId
  readonly firstInMore: boolean
  readonly canMoveUp: boolean
  readonly canMoveDown: boolean
  readonly onMove: (direction: MoveDirection) => void
}) {
  const Icon = SIDEBAR_PAGE_ICONS[page]
  const label = SIDEBAR_PAGE_LABELS[page]
  return (
    <li data-qa="sidebar-arrange-page" data-page={page} className="flex flex-col text-sm">
      {firstInMore ? (
        <p
          data-qa="sidebar-arrange-pages-divider"
          className="my-1.5 border-t border-border-light pt-1.5 text-xs text-text-tertiary"
        >
          Pages above show in the sidebar. Pages below are in More.
        </p>
      ) : null}
      <div className="flex h-8 items-center gap-2">
        <Icon aria-hidden="true" className="size-3.5 shrink-0 text-text-tertiary" />
        <span className="min-w-0 flex-1 truncate text-text-secondary">{label}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Move ${label} up`}
          title="Move up"
          data-page={page}
          data-move="up"
          disabled={!canMoveUp}
          onClick={() => onMove('up')}
        >
          <ArrowUp aria-hidden="true" className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Move ${label} down`}
          title="Move down"
          data-page={page}
          data-move="down"
          disabled={!canMoveDown}
          onClick={() => onMove('down')}
        >
          <ArrowDown aria-hidden="true" className="size-3.5" />
        </Button>
      </div>
    </li>
  )
}
