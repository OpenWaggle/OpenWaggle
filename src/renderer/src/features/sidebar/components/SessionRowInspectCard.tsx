import type { SessionSummary } from '@shared/types/session'
import { Info } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { HoverCard } from '@/shared/ui/HoverCard'
import type { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { SessionRowHoverInspector } from './SessionRowHoverInspector'

/**
 * Deferred wrapper around `HoverCard` + `SessionRowHoverInspector` so neither `HoverCard` nor
 * the inspector enters the sidebar's first-load bundle until a user actually hovers, focuses, or
 * clicks the Inspect action on a row.
 */
export function SessionRowInspectCard({
  session,
  status,
  workerAttention,
  actions,
  initialOpenedBy,
}: {
  readonly session: SessionSummary
  readonly status: ReturnType<typeof useSessionRowStatus>
  readonly workerAttention: QueenWorkerAttention
  readonly actions: SidebarSessionActions
  readonly initialOpenedBy: 'pointer' | 'focus' | 'press'
}) {
  return (
    <HoverCard
      label={`Details for ${session.title}`}
      initialOpenedBy={initialOpenedBy}
      trigger={(triggerProps) => (
        <Button
          {...triggerProps}
          variant="unstyled"
          type="button"
          data-qa="sidebar-row-inspect"
          aria-label={`Inspect session ${session.title}`}
          title="Inspect session details"
          onClick={(event) => {
            event.stopPropagation()
            triggerProps.onClick()
          }}
          className="flex size-5 shrink-0 items-center justify-center rounded text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary"
        >
          <Info aria-hidden="true" className="size-3" />
        </Button>
      )}
    >
      {(close) => (
        <SessionRowHoverInspector
          session={session}
          status={status}
          workerAttention={workerAttention}
          actions={actions}
          onClose={close}
        />
      )}
    </HoverCard>
  )
}
