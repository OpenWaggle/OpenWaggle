import type { SessionSummary } from '@shared/types/session'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { cn } from '@/shared/lib/cn'
import {
  AlertTriangle,
  ChessQueen,
  CircleCheck,
  Pencil,
  PictureInPicture2,
  Terminal,
} from 'lucide-react'
import type { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import type { IdleCardSignal, IdleCardSignalKind } from '../lib/idle-card-signal'
import { formatSessionDuration } from '../lib/session-duration'
import type { SidebarRowDisplayPrefs } from '../state/sidebar-view-fields'
import { SessionLiveDuration } from './SessionLiveDuration'

type RowStatus = ReturnType<typeof useSessionRowStatus>

const HOVER_FADE =
  'transition-opacity group-hover:opacity-0 group-has-[[data-sidebar-hover-bar]:focus-within]:opacity-0'

const IDLE_SIGNAL_VIEW: Record<
  IdleCardSignalKind,
  {
    readonly icon: React.ComponentType<{ className?: string }>
    readonly qa: string
    readonly pulse?: boolean
  }
> = {
  'edit-wait': { icon: Pencil, qa: 'sidebar-row-edit-wait' },
  'workers-need-you': { icon: ChessQueen, qa: 'sidebar-row-workers-need-you' },
  'popped-out': { icon: PictureInPicture2, qa: 'sidebar-row-popped-out' },
  'unsent-draft': { icon: Pencil, qa: 'sidebar-row-unsent-draft' },
  'terminals-running': { icon: Terminal, qa: 'sidebar-row-terminals', pulse: true },
}

const COMPACT_PILL_BASE = cn(
  'inline-flex shrink-0 items-center font-semibold text-xs leading-tight',
  HOVER_FADE,
)

function renderCardTopLead(
  status: RowStatus,
  prefs: SidebarRowDisplayPrefs,
  idleSignal: IdleCardSignal | null,
) {
  if (status.isAttention) {
    const StatusIcon = status.hasInterruptedRun ? AlertTriangle : status.StatusIcon
    return (
      <span
        data-qa="sidebar-row-state"
        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--row-color)_16%,transparent)] px-1.5 py-px font-semibold text-xs leading-tight"
        style={{ color: status.stateColorVar }}
      >
        {StatusIcon === null ? null : <StatusIcon className="size-3 shrink-0" />}
        <span>{status.stateLabel}</span>
        <span aria-hidden="true" className="opacity-75">
          →
        </span>
      </span>
    )
  }
  if (status.isInFlight) {
    const StatusIcon = status.StatusIcon
    return (
      <span
        data-qa="sidebar-row-state"
        className="inline-flex min-w-0 items-center gap-1 truncate font-semibold text-xs leading-tight"
        style={{ color: status.stateColorVar }}
      >
        {StatusIcon === null ? null : (
          <span
            data-qa="sidebar-row-glyph-motion"
            className={cn('grid size-3 shrink-0 place-items-center', status.animateClass)}
          >
            <StatusIcon className="size-3" />
          </span>
        )}
        <span className="truncate">{status.phase ?? status.stateLabel}</span>
        {prefs.showDuration ? <SessionLiveDuration startedAt={status.runStartedAt} /> : null}
      </span>
    )
  }
  if (status.state === 'completed') {
    const doneDuration = prefs.showDuration ? formatSessionDuration(status.lastTurnDurationMs) : ''
    return (
      <span
        data-qa="sidebar-row-state"
        className="inline-flex shrink-0 items-center gap-1 font-semibold text-xs leading-tight"
        style={{ color: status.stateColorVar }}
      >
        <CircleCheck aria-hidden="true" className="size-3 shrink-0" />
        <span>{doneDuration === '' ? 'Done' : `Done in ${doneDuration}`}</span>
      </span>
    )
  }
  if (idleSignal === null) return null
  const { icon: Icon, qa, pulse } = IDLE_SIGNAL_VIEW[idleSignal.kind]
  return (
    <span
      data-qa={qa}
      className={cn(
        'inline-flex min-w-0 items-center gap-1 truncate text-xs leading-tight',
        idleSignal.tone === 'warning' ? 'font-semibold text-warning' : 'font-medium text-progress',
      )}
    >
      {pulse ? (
        <span className="grid size-3 shrink-0 place-items-center animate-pulse motion-reduce:animate-none">
          <Icon aria-hidden="true" className="size-3" />
        </span>
      ) : (
        <Icon aria-hidden="true" className="size-3 shrink-0" />
      )}
      <span className="truncate">{idleSignal.label}</span>
    </span>
  )
}

/** Compact age stamp that yields cleanly to the hover actions overlay. */
export function SessionRowWhen({ updatedAt }: { readonly updatedAt: number }) {
  return (
    <span
      data-qa="sidebar-row-when"
      className={cn('flex-none text-xs text-text-muted tabular-nums', HOVER_FADE)}
    >
      {formatCompactRelativeTime(updatedAt)}
    </span>
  )
}

/** Top status strip of a 3-Zone Card; returns null for quiet idle rows. */
export function SessionCardTopStrip({
  session,
  status,
  prefs,
  idleSignal,
}: {
  readonly session: SessionSummary
  readonly status: RowStatus
  readonly prefs: SidebarRowDisplayPrefs
  readonly idleSignal: IdleCardSignal | null
}) {
  if (status.state === 'idle' && idleSignal === null) return null
  return (
    <div
      data-qa="sidebar-row-card-top"
      className="flex h-4 min-w-0 items-center justify-between gap-1.5"
    >
      <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
        {renderCardTopLead(status, prefs, idleSignal)}
      </div>
      <SessionRowWhen updatedAt={session.updatedAt} />
    </div>
  )
}

/** Trailing status/time pill on Line 1 of a Compact (2-Zone) Card. */
export function SessionCompactRightStatus({
  session,
  status,
  prefs,
}: {
  readonly session: SessionSummary
  readonly status: RowStatus
  readonly prefs: SidebarRowDisplayPrefs
}) {
  const StatusIcon = status.hasInterruptedRun ? AlertTriangle : status.StatusIcon
  const doneDuration = prefs.showDuration ? formatSessionDuration(status.lastTurnDurationMs) : ''

  if (status.isAttention) {
    return (
      <span
        data-qa="sidebar-row-state"
        className={cn(
          COMPACT_PILL_BASE,
          'gap-1 rounded-full bg-[color-mix(in_srgb,var(--row-color)_16%,transparent)] px-1.5 py-px',
        )}
        style={{ color: status.stateColorVar }}
      >
        {StatusIcon === null ? null : <StatusIcon className="size-2.5 shrink-0" />}
        <span>{status.stateLabel}</span>
      </span>
    )
  }

  if (status.isInFlight) {
    return (
      <span
        data-qa="sidebar-row-state"
        className={cn(COMPACT_PILL_BASE, 'gap-0.5')}
        style={{ color: status.stateColorVar }}
      >
        <span>{status.phase ?? status.stateLabel}</span>
        {prefs.showDuration ? <SessionLiveDuration startedAt={status.runStartedAt} /> : null}
      </span>
    )
  }

  if (status.state === 'completed') {
    return (
      <span
        data-qa="sidebar-row-state"
        className={cn(COMPACT_PILL_BASE, 'gap-1')}
        style={{ color: status.stateColorVar }}
      >
        <CircleCheck aria-hidden="true" className="size-3 shrink-0" />
        <span>{doneDuration === '' ? 'Done' : doneDuration}</span>
      </span>
    )
  }

  return <SessionRowWhen updatedAt={session.updatedAt} />
}
