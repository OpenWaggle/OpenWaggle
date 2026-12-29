import type { SessionSummary } from '@shared/types/session'
import {
  CalendarClock,
  ChessQueen,
  CornerDownRight,
  GitBranch,
  ListTree,
  Pickaxe,
  Split,
} from 'lucide-react'
import { NotificationMutedIndicator } from '@/features/desktop-notifications/components'
import { cn } from '@/shared/lib/cn'
import { Button } from '@/shared/ui/Button'
import { useSessionGitIndicator, useSessionWorktreeDiff } from '../hooks/useSessionGitIndicators'
import { sessionLineagePresentation } from '../lib/session-lineage'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarRowDisplayPrefs } from '../state/sidebar-view-fields'

/** Queen Worker count + Needs-you badge in the telemetry bar; toggles the bounded Worker drawer. */
export function QueenSummaryPill({
  workerCount,
  lineageTitle,
  attention,
  expanded,
  onToggle,
  suppressAttention = false,
}: {
  readonly workerCount: number
  readonly lineageTitle: string
  readonly attention: QueenWorkerAttention
  readonly expanded: boolean
  readonly onToggle: (() => void) | null
  readonly suppressAttention?: boolean
}) {
  const needYou = attention.needYou
  const waiting = attention.waiting
  const showNeedYou = needYou > 0 && !suppressAttention
  const details = [
    needYou > 0 ? `${String(needYou)} need you` : null,
    waiting > 0 ? `${String(waiting)} waiting` : null,
  ].filter(Boolean)
  const label = details.length > 0 ? `${lineageTitle} · ${details.join(', ')}` : lineageTitle
  const pillClass = cn(
    'relative z-10 inline-flex h-4.5 shrink-0 items-center gap-1 rounded border px-1 text-xs tabular-nums transition-colors',
    showNeedYou
      ? 'border-[color-mix(in_srgb,var(--color-warning)_50%,transparent)] bg-[color-mix(in_srgb,var(--color-warning)_15%,transparent)] font-semibold text-warning'
      : 'border-border-light bg-bg-tertiary text-text-secondary hover:text-text-primary',
    expanded && 'ring-1 ring-border-light',
  )

  const content = (
    <>
      <ChessQueen aria-hidden="true" className="size-2.5" />
      {workerCount > 0 ? <span>{workerCount}</span> : null}
      {showNeedYou ? (
        <span data-qa="sidebar-row-worker-attention">{`· ● ${String(needYou)}`}</span>
      ) : null}
    </>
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
        {content}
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
      {content}
    </Button>
  )
}

function formatDerivationLabel(derivation: SessionSummary['derivation']) {
  if (derivation === undefined) return null
  const verb = derivation.position === 'before' ? 'Forked' : 'Cloned'
  const source = derivation.sourceTitle ?? String(derivation.sourceSessionId)
  return `${verb} from ${source}`
}

export function TelemetryLeadMarks({
  session,
  visibleBranches,
  showLineageParent,
  scheduledTaskName,
}: {
  readonly session: SessionSummary
  readonly visibleBranches: number
  readonly showLineageParent: boolean
  readonly scheduledTaskName: string | null
}) {
  const lineage = sessionLineagePresentation(session)
  const showScheduled = scheduledTaskName !== null && scheduledTaskName.trim() !== ''
  const cloneLabel = formatDerivationLabel(session.derivation)
  const workerParent = showLineageParent ? session.lineage?.parentTitle : undefined
  return (
    <>
      {lineage?.role === 'worker' ? (
        <span
          role="img"
          aria-label={lineage.title}
          title={lineage.title}
          className="pointer-events-none inline-flex min-w-0 items-center gap-0.5 truncate"
        >
          <Pickaxe aria-hidden="true" className="size-2.5 shrink-0" />
          {workerParent ? <span className="truncate">{`Spawned by ${workerParent}`}</span> : null}
          {lineage.workerCount > 0 ? (
            <span className="tabular-nums">{lineage.workerCount}</span>
          ) : null}
        </span>
      ) : null}
      {cloneLabel === null ? null : (
        <span
          role="img"
          aria-label={cloneLabel}
          title={cloneLabel}
          className="inline-flex shrink-0 items-center opacity-75"
        >
          <CornerDownRight aria-hidden="true" className="size-2.5 shrink-0" />
        </span>
      )}
      {showScheduled ? (
        <span
          role="img"
          aria-label={`Scheduled task: ${scheduledTaskName}`}
          title={`Scheduled task: ${scheduledTaskName}`}
          className="inline-flex shrink-0 items-center opacity-75"
        >
          <CalendarClock aria-hidden="true" className="size-2.5 shrink-0" />
        </span>
      ) : null}
      {visibleBranches > 1 ? (
        <span
          role="img"
          aria-label={`${String(visibleBranches)} conversation branches`}
          title={`${String(visibleBranches)} conversation branches`}
          className="inline-flex shrink-0 items-center gap-0.5 tabular-nums opacity-75"
        >
          <ListTree aria-hidden="true" className="size-2.5" />
          <span>{visibleBranches}</span>
        </span>
      ) : null}
      <NotificationMutedIndicator sessionId={String(session.id)} />
    </>
  )
}

export function TelemetryGitLead({
  session,
  prefs,
  gitBranch,
}: {
  readonly session: SessionSummary
  readonly prefs: SidebarRowDisplayPrefs
  readonly gitBranch: string | null
}) {
  const gitIndicator = useSessionGitIndicator(session)
  const worktreeDiff = useSessionWorktreeDiff(session)
  const isWorktree = session.workspaceKind === 'worktree'

  return (
    <>
      {prefs.showBranch && gitBranch !== null ? (
        <span
          data-qa="sidebar-row-branch"
          title={`${isWorktree ? 'Worktree' : 'Branch'}: ${gitBranch}`}
          className="inline-flex min-w-0 items-center gap-1"
        >
          {isWorktree ? (
            <Split aria-hidden="true" className="size-2.5 shrink-0" />
          ) : (
            <GitBranch aria-hidden="true" className="size-2.5 shrink-0" />
          )}
          <span className="min-w-0 truncate font-mono text-xs">{gitBranch}</span>
        </span>
      ) : null}
      {gitIndicator.label === '' ? null : (
        <span
          role="img"
          title={gitIndicator.description}
          aria-label={gitIndicator.description}
          className="shrink-0 font-mono text-xs tabular-nums"
        >
          {gitIndicator.label}
        </span>
      )}
      {prefs.showWorktreeDiff && worktreeDiff !== null ? (
        <span
          data-qa="sidebar-row-worktree-diff"
          role="img"
          title={worktreeDiff.description}
          aria-label={worktreeDiff.description}
          className="inline-flex shrink-0 items-center gap-0.5 font-mono text-xs tabular-nums"
        >
          <span className="text-diff-add-mark">{`+${String(worktreeDiff.additions)}`}</span>
          <span className="text-diff-remove-text">{`-${String(worktreeDiff.deletions)}`}</span>
        </span>
      ) : null}
    </>
  )
}
