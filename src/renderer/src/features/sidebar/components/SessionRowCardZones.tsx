import type { SessionSummary } from '@shared/types/session'
import { formatCompactRelativeTime } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { cn } from '@/shared/lib/cn'
import { AlertTriangle, ChessQueen, CircleCheck, GitBranch, Pickaxe, Split } from 'lucide-react'
import type { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import { formatSessionDuration } from '../lib/session-duration'
import { sessionLineagePresentation } from '../lib/session-lineage'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarRowDisplayPrefs } from '../state/sidebar-view-fields'
import { SessionLiveDuration } from './SessionLiveDuration'

type RowStatus = ReturnType<typeof useSessionRowStatus>

function AttentionTopPill({
  status,
  onSelect,
}: {
  readonly status: RowStatus
  readonly onSelect: () => void
}) {
  const StatusIcon = status.hasInterruptedRun ? AlertTriangle : status.StatusIcon
  return (
    <Button
      variant="unstyled"
      type="button"
      data-qa="sidebar-row-state"
      onClick={(event) => {
        event.stopPropagation()
        onSelect()
      }}
      className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--row-color)_16%,transparent)] px-1.5 py-px font-semibold text-xs leading-tight transition-colors hover:bg-[color-mix(in_srgb,var(--row-color)_26%,transparent)]"
      style={{ color: status.stateColorVar }}
    >
      {StatusIcon === null ? null : <StatusIcon className="size-3 shrink-0" />}
      <span>{status.stateLabel}</span>
      <span aria-hidden="true" className="opacity-75">
        →
      </span>
    </Button>
  )
}

function InFlightTopLead({
  status,
  showDuration,
}: {
  readonly status: RowStatus
  readonly showDuration: boolean
}) {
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
      {showDuration ? <SessionLiveDuration startedAt={status.runStartedAt} /> : null}
    </span>
  )
}

function IdleWorkspaceTag({ session }: { readonly session: SessionSummary }) {
  if (session.projectPath === null) {
    return <span className="text-xs text-text-muted leading-tight">Chat</span>
  }
  const isWorktree = session.workspaceKind === 'worktree'
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-text-muted leading-tight">
      {isWorktree ? (
        <Split aria-hidden="true" className="size-2.5 shrink-0" />
      ) : (
        <GitBranch aria-hidden="true" className="size-2.5 shrink-0" />
      )}
      <span>{isWorktree ? 'Worktree' : 'Local'}</span>
    </span>
  )
}

function SessionCardTopLead({
  session,
  status,
  prefs,
  onSelect,
}: {
  readonly session: SessionSummary
  readonly status: RowStatus
  readonly prefs: SidebarRowDisplayPrefs
  readonly onSelect: () => void
}) {
  if (status.isAttention) return <AttentionTopPill status={status} onSelect={onSelect} />
  if (status.isInFlight) {
    return <InFlightTopLead status={status} showDuration={prefs.showDuration} />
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
  return <IdleWorkspaceTag session={session} />
}

/** Top status strip of a 3-Zone Card: semantic status pill or workspace tag on left, time on right. */
export function SessionCardTopStrip({
  session,
  status,
  prefs,
  onSelect,
}: {
  readonly session: SessionSummary
  readonly status: RowStatus
  readonly prefs: SidebarRowDisplayPrefs
  readonly onSelect: () => void
}) {
  return (
    <div
      data-qa="sidebar-row-card-top"
      className="flex h-4 min-w-0 items-center justify-between gap-1.5"
    >
      <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
        <SessionCardTopLead session={session} status={status} prefs={prefs} onSelect={onSelect} />
      </div>

      <span
        data-qa="sidebar-row-when"
        className="flex-none text-xs text-text-muted tabular-nums transition-opacity group-hover:opacity-0 group-has-[[data-sidebar-hover-bar]:focus-within]:opacity-0"
      >
        {formatCompactRelativeTime(session.updatedAt)}
      </span>
    </div>
  )
}

/** Trailing status/time pill on Line 1 of a Compact (2-Zone) Card. */
export function SessionCompactRightStatus({
  session,
  status,
  prefs,
  onSelect,
}: {
  readonly session: SessionSummary
  readonly status: RowStatus
  readonly prefs: SidebarRowDisplayPrefs
  readonly onSelect: () => void
}) {
  const StatusIcon = status.hasInterruptedRun ? AlertTriangle : status.StatusIcon
  const doneDuration = prefs.showDuration ? formatSessionDuration(status.lastTurnDurationMs) : ''
  const liveLabel = status.phase ?? status.stateLabel

  if (status.isAttention) {
    return (
      <Button
        variant="unstyled"
        type="button"
        data-qa="sidebar-row-state"
        onClick={(event) => {
          event.stopPropagation()
          onSelect()
        }}
        className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--row-color)_16%,transparent)] px-1.5 py-px font-semibold text-xs leading-tight transition-opacity group-hover:opacity-0 group-has-[[data-sidebar-hover-bar]:focus-within]:opacity-0"
        style={{ color: status.stateColorVar }}
      >
        {StatusIcon === null ? null : <StatusIcon className="size-2.5 shrink-0" />}
        <span>{status.stateLabel}</span>
      </Button>
    )
  }

  if (status.isInFlight) {
    return (
      <span
        data-qa="sidebar-row-state"
        className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-xs leading-tight transition-opacity group-hover:opacity-0 group-has-[[data-sidebar-hover-bar]:focus-within]:opacity-0"
        style={{ color: status.stateColorVar }}
      >
        <span>{liveLabel}</span>
        {prefs.showDuration ? <SessionLiveDuration startedAt={status.runStartedAt} /> : null}
      </span>
    )
  }

  if (status.state === 'completed') {
    return (
      <span
        data-qa="sidebar-row-state"
        className="inline-flex shrink-0 items-center gap-1 font-semibold text-xs leading-tight transition-opacity group-hover:opacity-0 group-has-[[data-sidebar-hover-bar]:focus-within]:opacity-0"
        style={{ color: status.stateColorVar }}
      >
        <CircleCheck aria-hidden="true" className="size-3 shrink-0" />
        <span>{doneDuration === '' ? 'Done' : doneDuration}</span>
      </span>
    )
  }

  return (
    <span
      data-qa="sidebar-row-when"
      className="flex-none text-xs text-text-muted tabular-nums transition-opacity group-hover:opacity-0 group-has-[[data-sidebar-hover-bar]:focus-within]:opacity-0"
    >
      {formatCompactRelativeTime(session.updatedAt)}
    </span>
  )
}

/** Queen Worker count + Needs-you badge in the telemetry bar; toggles the bounded Worker drawer. */
export function QueenSummaryPill({
  workerCount,
  lineageTitle,
  attention,
  expanded,
  onToggle,
}: {
  readonly workerCount: number
  readonly lineageTitle: string
  readonly attention: QueenWorkerAttention
  readonly expanded: boolean
  readonly onToggle: (() => void) | null
}) {
  const needYou = attention.needYou
  const label = needYou > 0 ? `${lineageTitle} · ${String(needYou)} need you` : lineageTitle
  const pillClass = cn(
    'relative z-10 inline-flex h-4.5 shrink-0 items-center gap-1 rounded border px-1 text-xs tabular-nums transition-colors',
    needYou > 0
      ? 'border-[color-mix(in_srgb,var(--color-warning)_50%,transparent)] bg-[color-mix(in_srgb,var(--color-warning)_15%,transparent)] font-semibold text-warning'
      : 'border-border-light bg-bg-tertiary text-text-secondary hover:text-text-primary',
    expanded && 'ring-1 ring-border-light',
  )

  if (onToggle === null) {
    return (
      <span
        data-qa="sidebar-session-lineage"
        role="img"
        aria-label={label}
        title={label}
        className={pillClass}
      >
        <ChessQueen aria-hidden="true" className="size-2.5" />
        {workerCount > 0 ? <span>{workerCount}</span> : null}
        {needYou > 0 ? (
          <span data-qa="sidebar-row-worker-attention">{`· ● ${String(needYou)}`}</span>
        ) : null}
      </span>
    )
  }

  return (
    <Button
      variant="unstyled"
      type="button"
      data-qa="sidebar-session-lineage"
      aria-label={`${label}. ${expanded ? 'Hide' : 'Show'} active Workers`}
      aria-expanded={expanded}
      title={`${label} — click to inspect active Workers`}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      className={pillClass}
    >
      <ChessQueen aria-hidden="true" className="size-2.5" />
      {workerCount > 0 ? <span>{workerCount}</span> : null}
      {needYou > 0 ? (
        <span data-qa="sidebar-row-worker-attention">{`· ● ${String(needYou)}`}</span>
      ) : null}
    </Button>
  )
}

/** Worker lineage mark in the telemetry bar (shows parent Queen label on pinned/search rows). */
export function WorkerLineageMark({
  session,
  showLineageParent,
}: {
  readonly session: SessionSummary
  readonly showLineageParent: boolean
}) {
  const lineage = sessionLineagePresentation(session)
  if (lineage?.role !== 'worker') return null
  return (
    <span
      role="img"
      aria-label={lineage.title}
      title={lineage.title}
      className="pointer-events-none inline-flex min-w-0 items-center gap-0.5 truncate"
    >
      <Pickaxe aria-hidden="true" className="size-2.5 shrink-0" />
      {showLineageParent && session.lineage?.parentTitle ? (
        <span className="truncate">{`Spawned by ${session.lineage.parentTitle}`}</span>
      ) : null}
      {lineage.workerCount > 0 ? <span className="tabular-nums">{lineage.workerCount}</span> : null}
    </span>
  )
}
