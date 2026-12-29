import type { SessionSummary } from '@shared/types/session'
import { Pencil, Terminal } from 'lucide-react'
import { useSessionNotificationMute } from '@/features/desktop-notifications'
import { useScheduledTaskLaunchedBy } from '@/features/scheduled-tasks'
import { useIsSessionPoppedOut } from '@/features/session-pop-out'
import { useRunningTerminalCount } from '@/features/terminal'
import {
  useSessionGitBranch,
  useSessionGitIndicator,
  useSessionWorktreeDiff,
} from '../hooks/useSessionGitIndicators'
import { useShownBranchCount } from '../hooks/useSessionWithPendingBranches'
import type { IdleCardSignalKind } from '../lib/idle-card-signal'
import { PINNED_SHORTCUT_LIMIT } from '../lib/pinned-sessions'
import { sessionLineagePresentation } from '../lib/session-lineage'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import type { SidebarRowDisplayPrefs } from '../state/sidebar-view-fields'
import { SessionRowChangeRequest } from './SessionRowChangeRequest'
import { QueenSummaryPill, TelemetryGitLead, TelemetryLeadMarks } from './SessionRowTelemetryParts'

export interface SessionRowTelemetrySignals {
  readonly promotedIdleSignal: IdleCardSignalKind | null
  readonly hasUnsentDraft: boolean
}

export interface SessionRowTelemetryWorkers {
  readonly expanded: boolean
  readonly onToggle: (() => void) | null
}

export interface SessionRowTelemetryBarProps {
  readonly session: SessionSummary
  readonly prefs: SidebarRowDisplayPrefs
  readonly projectLabel: string
  readonly shortcutIndex: number | null
  readonly workerAttention: QueenWorkerAttention
  readonly showLineageParent: boolean
  readonly workers: SessionRowTelemetryWorkers
  readonly idleSignals?: SessionRowTelemetrySignals
}

function hasSessionTelemetryMeta(
  session: SessionSummary,
  visibleBranches: number,
  scheduledTaskName: string | null,
) {
  return (
    session.lineage?.role === 'queen' ||
    session.lineage?.role === 'worker' ||
    session.derivation !== undefined ||
    visibleBranches > 1 ||
    (scheduledTaskName !== null && scheduledTaskName.trim() !== '')
  )
}

function TelemetryTail({
  session,
  prefs,
  terminalCount,
  showTerminals,
  suppressQueenAttention,
  workerAttention,
  workers,
  shortcutIndex,
}: {
  readonly session: SessionSummary
  readonly prefs: SidebarRowDisplayPrefs
  readonly terminalCount: number
  readonly showTerminals: boolean
  readonly suppressQueenAttention: boolean
  readonly workerAttention: QueenWorkerAttention
  readonly workers: SessionRowTelemetryWorkers
  readonly shortcutIndex: number | null
}) {
  const lineage = sessionLineagePresentation(session)
  const showShortcut = shortcutIndex !== null && shortcutIndex < PINNED_SHORTCUT_LIMIT
  const terminalLabel = `${String(terminalCount)} running terminal${terminalCount === 1 ? '' : 's'}`
  return (
    <span data-qa="sidebar-row-tail" className="flex flex-none items-center gap-1">
      {showTerminals ? (
        <span
          role="img"
          aria-label={terminalLabel}
          title={terminalLabel}
          className="inline-flex shrink-0 items-center gap-0.5 text-progress tabular-nums"
        >
          <span className="grid size-2.5 place-items-center animate-pulse motion-reduce:animate-none">
            <Terminal aria-hidden="true" className="size-2.5" />
          </span>
          <span className="text-xs">{terminalCount}</span>
        </span>
      ) : null}
      {lineage?.role === 'queen' ? (
        <QueenSummaryPill
          workerCount={lineage.workerCount}
          lineageTitle={lineage.title}
          attention={workerAttention}
          expanded={workers.expanded}
          onToggle={workers.onToggle}
          suppressAttention={suppressQueenAttention}
        />
      ) : null}
      {prefs.showChangeRequest ? <SessionRowChangeRequest session={session} detailed /> : null}
      {showShortcut ? (
        <span
          aria-hidden="true"
          className="flex-none rounded border border-border-light bg-bg-tertiary px-1 py-0.5 font-mono text-xs text-text-tertiary leading-none"
        >
          {`\u2318${String(shortcutIndex + 1)}`}
        </span>
      ) : null}
    </span>
  )
}

function resolveTelemetryFlags(
  session: SessionSummary,
  poppedOut: boolean,
  terminalCount: number,
  idleSignals: SessionRowTelemetrySignals | undefined,
) {
  const promoted = idleSignals?.promotedIdleSignal ?? null
  return {
    showPoppedOut: poppedOut && promoted !== 'popped-out',
    showEditWait: session.followUpEditHeldAt !== undefined && promoted !== 'edit-wait',
    showUnsentDraft: (idleSignals?.hasUnsentDraft ?? false) && promoted !== 'unsent-draft',
    showTerminals: terminalCount > 0 && promoted !== 'terminals-running',
    suppressQueenAttention: promoted === 'workers-need-you',
  }
}

/**
 * Zone 3 (bottom telemetry bar) for Compact and 3-Zone Session cards.
 * Collapses to null when a Chat has no workspace, Hive, terminal, or change-request metadata.
 */
export function SessionRowTelemetryBar({
  session,
  prefs,
  projectLabel,
  shortcutIndex,
  workerAttention,
  showLineageParent,
  workers,
  idleSignals,
}: SessionRowTelemetryBarProps) {
  const gitBranch = useSessionGitBranch(session)
  const gitIndicator = useSessionGitIndicator(session)
  const worktreeDiff = useSessionWorktreeDiff(session)
  const terminalCount = useRunningTerminalCount(String(session.id))
  const scheduledTaskName = useScheduledTaskLaunchedBy(String(session.id))
  const poppedOut = useIsSessionPoppedOut(session.id)
  const { muted } = useSessionNotificationMute(String(session.id))
  const hasChangeRequest = useSidebarChangeRequestStore(
    (state) => state.rows.has(session.id) || state.linked?.has(session.id) === true,
  )
  const visibleBranches = useShownBranchCount(session)
  const { showPoppedOut, showEditWait, showUnsentDraft, showTerminals, suppressQueenAttention } =
    resolveTelemetryFlags(session, poppedOut, terminalCount, idleSignals)

  const visible = [
    prefs.showBranch && gitBranch !== null,
    gitIndicator.label !== '',
    prefs.showWorktreeDiff && worktreeDiff !== null,
    prefs.showChangeRequest && hasChangeRequest,
    showTerminals,
    showPoppedOut,
    showEditWait,
    showUnsentDraft,
    muted,
    projectLabel !== '',
    shortcutIndex !== null && shortcutIndex < PINNED_SHORTCUT_LIMIT,
    hasSessionTelemetryMeta(session, visibleBranches, scheduledTaskName),
  ].some(Boolean)
  if (!visible) return null

  return (
    <div
      data-qa="sidebar-row-line2"
      className="flex min-h-4 min-w-0 items-center justify-between gap-1.5 text-xs text-text-tertiary leading-normal"
    >
      <span
        data-qa="sidebar-row-lead"
        className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden whitespace-nowrap"
      >
        {showPoppedOut ? (
          <span data-qa="sidebar-row-popped-out" className="shrink-0 font-semibold text-accent">
            Popped out
          </span>
        ) : null}
        {showEditWait ? (
          <span
            data-qa="sidebar-row-edit-wait"
            className="inline-flex shrink-0 items-center gap-0.5 text-warning"
          >
            <Pencil aria-hidden="true" className="size-2.5" />
            Waiting on your edit
          </span>
        ) : null}
        {showUnsentDraft ? (
          <span
            data-qa="sidebar-row-unsent-draft"
            className="inline-flex shrink-0 items-center gap-0.5 text-progress"
          >
            <Pencil aria-hidden="true" className="size-2.5" />
            Unsent draft
          </span>
        ) : null}
        {projectLabel === '' ? null : (
          <span
            title={projectLabel}
            className="max-w-24 shrink-0 truncate font-medium text-text-secondary"
          >
            {projectLabel}
          </span>
        )}
        <TelemetryGitLead session={session} prefs={prefs} gitBranch={gitBranch} />
        <TelemetryLeadMarks
          session={session}
          visibleBranches={visibleBranches}
          showLineageParent={showLineageParent}
          scheduledTaskName={scheduledTaskName}
        />
      </span>
      <TelemetryTail
        session={session}
        prefs={prefs}
        terminalCount={terminalCount}
        showTerminals={showTerminals}
        suppressQueenAttention={suppressQueenAttention}
        workerAttention={workerAttention}
        workers={workers}
        shortcutIndex={shortcutIndex}
      />
    </div>
  )
}
