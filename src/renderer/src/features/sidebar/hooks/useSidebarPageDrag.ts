import type { DragEvent, MouseEvent } from 'react'
import { useRef } from 'react'
import { isSidebarPageId, type SidebarPageId } from '@/shared/lib/sidebar-pages'

/** A custom type, so a Pinned row or selected text dragged over a page is never read as a move. */
const SIDEBAR_PAGE_DRAG_TYPE = 'application/x-openwaggle-sidebar-page'

/** Where a dragged page starts: a shown row, or an item of the More menu. */
type SidebarPageDragOrigin = 'shown' | 'more'

interface ActiveDrag {
  readonly page: SidebarPageId
  readonly origin: SidebarPageDragOrigin
  readonly node: HTMLElement
  /** The source's own end, such as closing the More menu after one of its items is dropped. */
  readonly onDone: (() => void) | undefined
}

function clearDropTarget(event: DragEvent<HTMLElement>) {
  event.currentTarget.removeAttribute('data-drop-target')
}

/**
 * Drag and drop for the Pages section (ADR 0093, decision 4): among the shown rows, from a shown row
 * onto More, and from a More item onto a shown row, where the last shown row goes behind More. It
 * works as the Pinned rows do (native drag and drop under a custom type, feedback written to the
 * nodes), with the drop line drawn on the edge the page lands on.
 */
export function useSidebarPageDrag(input: {
  readonly pageOrder: readonly SidebarPageId[]
  readonly shownCount: number
  readonly onMove: (page: SidebarPageId, index: number) => void
}) {
  const { pageOrder, shownCount, onMove } = input
  const active = useRef<ActiveDrag | null>(null)
  // Set by a drag, cleared by the next press: Chromium sends no click after a drag, and this keeps
  // it that way should one arrive.
  const dragged = useRef(false)

  /** Ends the drag. A source the drop unmounted never gets its `dragend`, so the drop ends it too. */
  function finish() {
    const drag = active.current
    active.current = null
    drag?.node.removeAttribute('data-dragging')
    drag?.onDone?.()
  }

  /** The drag this event carries, when it is a page drag this section started. */
  function pageDrag(event: DragEvent<HTMLElement>) {
    const drag = active.current
    if (drag === null || !event.dataTransfer.types.includes(SIDEBAR_PAGE_DRAG_TYPE)) return null
    return drag
  }

  /** Reads the drop and ends the drag; null when the drop is not the drag this section started. */
  function droppedPage(event: DragEvent<HTMLElement>) {
    clearDropTarget(event)
    const drag = pageDrag(event)
    const page = event.dataTransfer.getData(SIDEBAR_PAGE_DRAG_TYPE)
    if (drag === null || !isSidebarPageId(page) || page !== drag.page) return null
    event.preventDefault()
    finish()
    return drag
  }

  return {
    /** Props for a drag source: a shown row, or a page item in the More menu. */
    source: (page: SidebarPageId, origin: SidebarPageDragOrigin, onDone?: () => void) => ({
      draggable: true,
      onPointerDown: () => {
        dragged.current = false
      },
      onDragStart: (event: DragEvent<HTMLElement>) => {
        dragged.current = true
        active.current = { page, origin, node: event.currentTarget, onDone }
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(SIDEBAR_PAGE_DRAG_TYPE, page)
        event.currentTarget.setAttribute('data-dragging', 'true')
      },
      onDragEnd: (event: DragEvent<HTMLElement>) => {
        event.currentTarget.removeAttribute('data-dragging')
        if (active.current?.page === page) finish()
      },
    }),
    /** Props for a shown row as a drop target: the page dropped takes the row's place. */
    row: (page: SidebarPageId, index: number) => ({
      onDragOver: (event: DragEvent<HTMLElement>) => {
        const drag = pageDrag(event)
        if (drag === null || drag.page === page) return
        event.preventDefault()
        // Coming from above, the page lands after the row; from below or from More, before it.
        const edge = pageOrder.indexOf(drag.page) < index ? 'after' : 'before'
        event.currentTarget.setAttribute('data-drop-target', edge)
      },
      onDragLeave: clearDropTarget,
      onDrop: (event: DragEvent<HTMLElement>) => {
        const drag = droppedPage(event)
        if (drag !== null && drag.page !== page) onMove(drag.page, index)
      },
    }),
    /** Props for the More row as a drop target: a shown row dropped goes behind More, first. */
    more: {
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (pageDrag(event)?.origin !== 'shown') return
        event.preventDefault()
        event.currentTarget.setAttribute('data-drop-target', 'into')
      },
      onDragLeave: clearDropTarget,
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (pageDrag(event)?.origin !== 'shown') {
          clearDropTarget(event)
          return
        }
        const drag = droppedPage(event)
        if (drag !== null) onMove(drag.page, shownCount)
      },
    },
    /** True for the click a drag may leave behind, which must not open a page. Never a key's. */
    consumeClick: (event: MouseEvent<HTMLElement>) => dragged.current && event.detail !== 0,
  }
}

/** What the Pages section drags and drops, kept on refs so nothing re-renders mid-gesture. */
export type SidebarPageDrag = ReturnType<typeof useSidebarPageDrag>
