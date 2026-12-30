import type { ReactNode } from 'react'
import { useWorkspaceTreeResize } from '@/shared/hooks/useWorkspaceTreeResize'
import { cn } from '@/shared/lib/cn'
import { Button } from './Button'

interface WorkspaceTreePanelProps {
  readonly children: ReactNode
  readonly open: boolean
  /** Files panel docks on the right; Changes panel docks on the left (ADR 0028 amendment). */
  readonly side?: 'left' | 'right'
}

/** Shared collapsible, resizable navigator shell for source review and diff review. */
export function WorkspaceTreePanel({ children, open, side = 'right' }: WorkspaceTreePanelProps) {
  if (!open) return null
  return <OpenWorkspaceTreePanel side={side}>{children}</OpenWorkspaceTreePanel>
}

function OpenWorkspaceTreePanel({
  children,
  side,
}: Required<Pick<WorkspaceTreePanelProps, 'children' | 'side'>>) {
  const resize = useWorkspaceTreeResize(side)
  const isLeft = side === 'left'

  return (
    <aside
      aria-label="Workspace navigator"
      className={cn(
        'relative flex h-full max-w-1/2 shrink-0 flex-col border-border bg-bg-secondary/80',
        isLeft ? 'border-r' : 'border-l',
      )}
      data-workspace-tree-panel="true"
      data-workspace-tree-side={side}
      style={{ width: `${String(resize.width)}px` }}
    >
      <Button
        variant="unstyled"
        type="button"
        aria-label={`Resize workspace navigator, currently ${String(resize.width)} pixels`}
        title="Drag or use arrow keys to resize"
        onKeyDown={resize.handleKeyDown}
        onLostPointerCapture={resize.handleLostPointerCapture}
        onPointerCancel={resize.handlePointerCancel}
        onPointerDown={resize.handlePointerDown}
        onPointerMove={resize.handlePointerMove}
        onPointerUp={resize.handlePointerUp}
        className={cn(
          'absolute inset-y-0 z-10 w-1 cursor-col-resize border-0 bg-transparent p-0 transition-colors',
          isLeft ? 'right-0' : 'left-0',
          resize.isResizing ? 'bg-accent/60' : 'hover:bg-accent/40 focus-visible:bg-accent/60',
        )}
      />
      {children}
    </aside>
  )
}
