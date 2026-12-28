import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { Archive, Info } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import type { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { SessionRowMenuTrigger } from './SessionRowParts'
import { SessionPinButton } from './SessionRowPinControls'
import { SessionRowPopOutButton } from './SessionRowPopOutButton'

const LazySessionRowInspectCard = lazy(() =>
  import('./SidebarDeferredSurfaces').then((module) => ({
    default: module.SessionRowInspectCard,
  })),
)

/**
 * Hover actions, positioned over line one's right edge rather than in the row's flow.
 *
 * Purely additive by design: in flow they displaced the timestamp and shifted the row's
 * content sideways as the pointer arrived. The gradient keeps the title readable where it
 * passes underneath. Only the buttons take the pointer: the gradient's lead-in lies over the row,
 * and a press on it must still open the Session.
 */
export function SessionRowHoverActions({
  onActiveBackground,
  menuOpen,
  children,
}: {
  /** The row wears `bg-bg-active` (open row or Hive home), so the gradient must blend into it. */
  readonly onActiveBackground: boolean
  readonly menuOpen: boolean
  readonly children: React.ReactNode
}) {
  return (
    <span
      data-qa="sidebar-row-hover-actions"
      data-sidebar-hover-bar=""
      className={cn(
        'pointer-events-none absolute top-1 right-1.5 z-10 flex gap-px pl-3.5 transition-opacity *:pointer-events-auto',
        // A one-line row that ends in its change request glyph keeps the glyph in view and reachable.
        'group-has-data-one-line-glyph:right-7.5',
        'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
        menuOpen ? 'opacity-100' : null,
        onActiveBackground
          ? '[background:linear-gradient(90deg,transparent,var(--color-bg-active)_24%)]'
          : '[background:linear-gradient(90deg,transparent,var(--color-bg-hover)_24%)]',
      )}
    >
      {children}
    </span>
  )
}

/** One-click Archive action revealed on row hover (reversible via Undo toast). */
export function SessionArchiveButton({
  session,
  onClick,
}: {
  readonly session: SessionSummary
  readonly onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <Button
      variant="unstyled"
      type="button"
      data-qa="sidebar-row-archive"
      aria-label={`Archive session ${session.title}`}
      title="Archive session"
      onClick={onClick}
      className="flex size-5 shrink-0 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-warning"
    >
      <Archive aria-hidden="true" className="size-3" />
    </Button>
  )
}

function SessionRowInspectTrigger({
  session,
  status,
  workerAttention,
  actions,
}: {
  readonly session: SessionSummary
  readonly status: ReturnType<typeof useSessionRowStatus>
  readonly workerAttention: QueenWorkerAttention
  readonly actions: SidebarSessionActions
}) {
  const [armedBy, setArmedBy] = useState<'pointer' | 'focus' | 'press' | null>(null)
  const fallbackButton = (
    <Button
      variant="unstyled"
      type="button"
      data-qa="sidebar-row-inspect"
      aria-label={`Inspect session ${session.title}`}
      aria-expanded={false}
      title="Inspect session details"
      onPointerEnter={() => setArmedBy((current) => current ?? 'pointer')}
      onFocus={() => setArmedBy((current) => current ?? 'focus')}
      onClick={(event) => {
        event.stopPropagation()
        setArmedBy('press')
      }}
      className="flex size-5 shrink-0 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary"
    >
      <Info aria-hidden="true" className="size-3" />
    </Button>
  )
  if (armedBy === null) return fallbackButton
  return (
    <Suspense fallback={fallbackButton}>
      <LazySessionRowInspectCard
        session={session}
        status={status}
        workerAttention={workerAttention}
        actions={actions}
        initialOpenedBy={armedBy}
      />
    </Suspense>
  )
}

export function SessionListItemHoverBar({
  session,
  sessionId,
  status,
  workerAttention,
  actions,
  controls,
}: {
  readonly session: SessionSummary
  readonly sessionId: SessionId
  readonly status: ReturnType<typeof useSessionRowStatus>
  readonly workerAttention: QueenWorkerAttention
  readonly actions: SidebarSessionActions
  readonly controls: {
    readonly isPinned: boolean
    readonly onActiveBackground: boolean
    readonly menuOpen: boolean
    readonly onOpenMenu: (event: React.MouseEvent<HTMLButtonElement>) => void
  }
}) {
  return (
    <SessionRowHoverActions
      onActiveBackground={controls.onActiveBackground}
      menuOpen={controls.menuOpen}
    >
      <SessionRowInspectTrigger
        session={session}
        status={status}
        workerAttention={workerAttention}
        actions={actions}
      />
      <SessionPinButton
        isPinned={controls.isPinned}
        session={session}
        onClick={(event) => {
          event.stopPropagation()
          actions.togglePin(sessionId)
        }}
      />
      <SessionArchiveButton
        session={session}
        onClick={(event) => {
          event.stopPropagation()
          actions.archive(sessionId)
        }}
      />
      <SessionRowPopOutButton session={session} actions={actions} />
      <SessionRowMenuTrigger session={session} onClick={controls.onOpenMenu} />
    </SessionRowHoverActions>
  )
}
