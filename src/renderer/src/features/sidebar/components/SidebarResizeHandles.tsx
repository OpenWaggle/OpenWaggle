import type { RefObject } from 'react'
import { cn } from '@/shared/lib/cn'
import type { SidebarResizeBounds } from '../hooks/left-sidebar-drag-dom'
import { useLeftSidebarResizeRail } from '../hooks/useLeftSidebarResizeRail'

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
