import { type RefObject, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { SidebarResizeBounds } from '../hooks/left-sidebar-drag-dom'
import { useLeftSidebarResizeRail } from '../hooks/useLeftSidebarResizeRail'
import { useLeftSidebarRestoreDrag } from '../hooks/useLeftSidebarRestoreDrag'

interface SidebarResizeRailProps {
  readonly outerRef: RefObject<HTMLDivElement | null>
  readonly navRef: RefObject<HTMLElement | null>
  readonly bounds: SidebarResizeBounds
  readonly currentWidth: number
  readonly onCommitWidth: (widthPx: number) => void
  readonly onCollapse: () => void
  readonly onResetWidth: () => void
}

/**
 * Right-edge resize separator for the docked left sidebar. Drag to widen, narrow, or pull left to
 * collapse; double-click or press Home to reset; ArrowLeft / ArrowRight resize by 16px.
 */
export function SidebarResizeRail(props: SidebarResizeRailProps) {
  const drag = useLeftSidebarResizeRail(props)

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={props.bounds.minWidth}
      aria-valuemax={props.bounds.maxWidth}
      aria-valuenow={props.currentWidth}
      data-qa="sidebar-resize-rail"
      title="Drag or use arrow keys to resize sidebar (double-click to reset)"
      tabIndex={0}
      className={cn(
        'no-drag absolute inset-y-0 -right-2 z-20 w-4 cursor-col-resize touch-none bg-transparent',
        'after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-transparent after:transition-colors',
        'hover:after:bg-accent/50 focus-visible:after:bg-accent/60 active:after:bg-accent/70 data-dragging:after:bg-accent/70',
      )}
      {...drag}
    />
  )
}

interface SidebarRestoreHandleProps {
  readonly outerRef: RefObject<HTMLDivElement | null>
  readonly navRef: RefObject<HTMLElement | null>
  readonly bounds: SidebarResizeBounds
  readonly savedWidth: number
  readonly onRestore: (widthPx?: number) => void
}

/**
 * Edge handle shown when the desktop sidebar is collapsed. Hover the left edge to reveal it, then
 * click to reopen at the saved width or drag right to pull the sidebar open to a custom width.
 */
export function SidebarRestoreHandle({
  outerRef,
  navRef,
  bounds,
  savedWidth,
  onRestore,
}: SidebarRestoreHandleProps) {
  const [near, setNear] = useState(false)
  const drag = useLeftSidebarRestoreDrag({ outerRef, navRef, bounds, savedWidth, near, onRestore })

  return (
    <div
      data-qa="sidebar-restore-edge"
      className="no-drag fixed top-1/2 left-2 z-30 h-16 w-4 -translate-y-1/2"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') setNear(true)
      }}
      onPointerLeave={() => setNear(false)}
    >
      <Button
        variant="unstyled"
        aria-label="Restore sidebar"
        data-qa="sidebar-restore-handle"
        title="Click or drag right to show sidebar"
        tabIndex={-1}
        className={cn(
          'absolute inset-0 cursor-e-resize touch-none border-0 bg-transparent p-0 transition-opacity',
          'before:absolute before:inset-y-0 before:left-0 before:w-1.5 before:rounded-full before:bg-border-light before:transition-colors',
          'hover:before:bg-accent/60 active:before:bg-accent/80 data-dragging:opacity-100 data-dragging:before:bg-accent/80',
          near ? 'opacity-100' : 'opacity-0',
        )}
        {...drag}
      />
    </div>
  )
}
