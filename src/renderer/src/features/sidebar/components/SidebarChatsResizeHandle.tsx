import { useRef, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import type { SidebarSectionOrder } from '../state/sidebar-view-fields'

/** One keyboard step: a row of Chats. */
const KEYBOARD_STEP_ROWS = 1

/**
 * The edge between Chats and its neighbour, which sets how tall Chats grows before it scrolls
 * (ADR 0093, decision 2). Drag it, or focus it and press ArrowUp or ArrowDown. The edge moves the
 * way the pointer or arrow does: above Chats, up makes Chats taller; below it, down does.
 *
 * Its 1px line shows at rest, so the edge reads as something to drag; it used to appear only on
 * hover, and the maintainer did not find it. Hover, keyboard focus and a drag strengthen it. It is
 * drawn only while Projects and Chats are both open and Chats has rows: folding either leaves
 * nothing to drag (`chatsResizable`).
 *
 * The height is the person's, so it is kept between `minPx` (the rows a short window leaves
 * Chats) and `maxPx` (what leaves Projects its minimum with Pages and Pinned at full size).
 */
export function SidebarChatsResizeHandle({
  order,
  heightPx,
  minPx,
  maxPx,
  rowPx,
  onResize,
}: {
  /** Projects first puts the handle above Chats; Chats first puts it below. */
  readonly order: SidebarSectionOrder
  readonly heightPx: number
  readonly minPx: number
  readonly maxPx: number
  readonly rowPx: number
  readonly onResize: (heightPx: number) => void
}) {
  const drag = useRef<{ readonly startY: number; readonly startPx: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const endDrag = () => {
    drag.current = null
    setDragging(false)
  }
  // Moving the edge down grows Chats when the edge is below it, and shrinks it when above.
  const growsDownward = order === 'chats-first' ? 1 : -1
  const upper = Math.max(minPx, maxPx)
  const clamp = (value: number) => Math.round(Math.min(upper, Math.max(minPx, value)))
  const valueNow = clamp(heightPx)
  const rows = Math.round(valueNow / rowPx)

  return (
    // A focusable separator is a widget: it takes the arrow keys and reports its value.
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize Chats"
      aria-valuenow={valueNow}
      aria-valuemin={minPx}
      aria-valuemax={upper}
      // The value is a height in pixels; a row count is what it means to the person.
      aria-valuetext={rows === 1 ? '1 row' : `${rows} rows`}
      tabIndex={0}
      title="Drag or use arrow keys to resize"
      data-qa="sidebar-chats-resize"
      data-dragging={dragging ? '' : undefined}
      className={cn(
        'no-drag relative h-1.5 shrink-0 cursor-row-resize',
        'before:absolute before:inset-x-3.5 before:top-1/2 before:h-px before:bg-border-light before:transition-colors',
        'hover:before:bg-accent-fill/50 focus-visible:before:bg-accent-fill/60 data-dragging:before:bg-accent-fill/70',
      )}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        const down = event.key === 'ArrowDown' ? 1 : -1
        onResize(clamp(valueNow + down * growsDownward * rowPx * KEYBOARD_STEP_ROWS))
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { startY: event.clientY, startPx: valueNow }
        setDragging(true)
      }}
      onPointerMove={(event) => {
        const start = drag.current
        if (start === null) return
        onResize(clamp(start.startPx + (event.clientY - start.startY) * growsDownward))
      }}
      onPointerUp={(event) => {
        endDrag()
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      }}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    />
  )
}
