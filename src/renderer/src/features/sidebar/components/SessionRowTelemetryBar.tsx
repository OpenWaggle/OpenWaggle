import type { SessionSummary } from '@shared/types/session'
import {
  CalendarClock,
  CornerDownRight,
  GitBranch,
  ListTree,
  Pencil,
  Split,
  Terminal,
} from 'lucide-react'
import { useSessionNotificationMute } from '@/features/desktop-notifications'
import { NotificationMutedIndicator } from '@/features/desktop-notifications/components'
import { useScheduledTaskLaunchedBy } from '@/features/scheduled-tasks'
import { useIsSessionPoppedOut } from '@/features/session-pop-out'
import { useRunningTerminalCount } from '@/features/terminal'
import {
  useSessionGitBranch,
  useSessionGitIndicator,
  useSessionWorktreeDiff,
} from '../hooks/useSessionGitIndicators'
import { useSessionWithPendingBranches } from '../hooks/useSessionWithPendingBranches'
import { PINNED_SHORTCUT_LIMIT } from '../lib/pinned-sessions'
import { sessionLineagePresentation } from '../lib/session-lineage'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import type { SidebarRowDisplayPrefs } from '../state/sidebar-view-fields'
import { QueenSummaryPill, WorkerLineageMark } from './SessionRowCardZones'
import { SessionRowChangeRequest } from './SessionRowChangeRequest'

export interface SessionRowTelemetryBarProps {
  readonly session: SessionSummary
  readonly prefs: SidebarRowDisplayPrefs
  readonly projectLabel: string
  readonly shortcutIndex: number | null
  readonly workerAttention: QueenWorkerAttention
  readonly showLineageParent: boolean
  readonly workersExpanded: boolean
  readonly onToggleWorkers: (() => void) | null
}

function TelemetryLeadMarks({
  session,
  showLineageParent,
  scheduledTaskName,
}: {
  readonly session: SessionSummary
  readonly showLineageParent: boolean
  readonly scheduledTaskName: string | null
}) {
  const { branches } = useSessionWithPendingBranches(session)
  const visibleBranches = (branches ?? []).filter((b) => b.archived !== true).length
  const showScheduled = scheduledTaskName !== null && scheduledTaskName.trim() !== ''
  const derivation = session.derivation
  const derivationVerb = derivation?.position === 'before' ? 'Forked' : 'Cloned'
  const derivationSource =
    derivation === undefined ? null : (derivation.sourceTitle ?? String(derivation.sourceSessionId))
  const cloneLabel =
    derivationSource === null
      ? `${derivationVerb} session`
      : `${derivationVerb} from ${derivationSource}`
  return (
    <>
      <WorkerLineageMark session={session} showLineageParent={showLineageParent} />
      {session.derivation === undefined ? null : (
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

function TelemetryGitLead({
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

function hasTelemetryContent(input: {
  readonly session: SessionSummary
  readonly prefs: SidebarRowDisplayPrefs
  readonly gitBranch: string | null
  readonly hasGitIndicator: boolean
  readonly hasWorktreeDiff: boolean
  readonly hasChangeRequest: boolean
  readonly terminalCount: number
  readonly poppedOut: boolean
  readonly muted: boolean
  readonly projectLabel: string
  readonly showShortcut: boolean
  readonly scheduledTaskName: string | null
}) {
  const { session, prefs } = input
  const { branches } = useSessionWithPendingBranches(session)
  const visibleBranches = (branches ?? []).filter((b) => b.archived !== true).length
  const signals: readonly boolean[] = [
    prefs.showBranch && input.gitBranch !== null,
    input.hasGitIndicator,
    prefs.showWorktreeDiff && input.hasWorktreeDiff,
    prefs.showChangeRequest && input.hasChangeRequest,
    input.terminalCount > 0,
    input.poppedOut,
    input.muted,
    input.projectLabel !== '',
    input.showShortcut,
    session.followUpEditHeldAt !== undefined,
    session.lineage?.role === 'queen' || session.lineage?.role === 'worker',
    session.derivation !== undefined,
    visibleBranches > 1,
    input.scheduledTaskName !== null && input.scheduledTaskName.trim() !== '',
  ]
  return signals.some(Boolean)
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
  workersExpanded,
  onToggleWorkers,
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
  const showShortcut = shortcutIndex !== null && shortcutIndex < PINNED_SHORTCUT_LIMIT
  const lineage = sessionLineagePresentation(session)

  const visible = hasTelemetryContent({
    session,
    prefs,
    gitBranch,
    hasGitIndicator: gitIndicator.label !== '',
    hasWorktreeDiff: worktreeDiff !== null,
    hasChangeRequest,
    terminalCount,
    poppedOut,
    muted,
    projectLabel,
    showShortcut,
    scheduledTaskName,
  })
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
        {poppedOut ? (
          <span data-qa="sidebar-row-popped-out" className="shrink-0 font-semibold text-accent">
            Popped out
          </span>
        ) : null}
        {session.followUpEditHeldAt === undefined ? null : (
          <span
            data-qa="sidebar-row-edit-wait"
            className="inline-flex shrink-0 items-center gap-0.5 text-warning"
          >
            <Pencil aria-hidden="true" className="size-2.5" />
            Waiting on your edit
          </span>
        )}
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
          showLineageParent={showLineageParent}
          scheduledTaskName={scheduledTaskName}
        />
      </span>

      <span data-qa="sidebar-row-tail" className="flex flex-none items-center gap-1">
        {terminalCount > 0 ? (
          <span
            role="img"
            aria-label={`${String(terminalCount)} running terminal${terminalCount === 1 ? '' : 's'}`}
            title={`${String(terminalCount)} running terminal${terminalCount === 1 ? '' : 's'}`}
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
            expanded={workersExpanded}
            onToggle={onToggleWorkers}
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
    </div>
  )
}
