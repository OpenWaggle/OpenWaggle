import type { SessionSummary } from '@shared/types/session'
import { useNavigate } from '@tanstack/react-router'
import { Archive, ArrowUpRight, ChessQueen, Copy, GitBranch, Split, Terminal } from 'lucide-react'
import { useRunningTerminalCount } from '@/features/terminal'
import type { SessionChangeRequestRow } from '@/queries/linked-change-request-view'
import { api } from '@/shared/lib/ipc'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import {
  useSessionGitBranch,
  useSessionGitIndicator,
  useSessionWorktreeDiff,
} from '../hooks/useSessionGitIndicators'
import type { useSessionRowStatus } from '../hooks/useSessionRowStatus'
import { formatSessionDuration } from '../lib/session-duration'
import type { QueenWorkerAttention } from '../lib/worker-attention'
import type { SidebarSessionActions } from '../model'
import { useSidebarChangeRequestStore } from '../state/sidebar-change-request-store'
import { openSessionHivePanel } from './open-session-hive-panel'
import { SessionLiveDuration } from './SessionLiveDuration'
import { usePopOutRowCommand } from './SessionRowPopOutButton'

type RowStatus = ReturnType<typeof useSessionRowStatus>

export interface SessionRowHoverInspectorProps {
  readonly session: SessionSummary
  readonly status: RowStatus
  readonly workerAttention: QueenWorkerAttention
  readonly actions: SidebarSessionActions
  readonly onClose: () => void
}

function formatInspectorStatusText(status: RowStatus) {
  const doneDuration = formatSessionDuration(status.lastTurnDurationMs)
  if (status.state === 'completed' && doneDuration !== '') return `Done in ${doneDuration}`
  return status.stateLabel !== '' ? status.stateLabel : 'Idle'
}

function InspectorWorkspaceRow({
  session,
  gitBranch,
}: {
  readonly session: SessionSummary
  readonly gitBranch: string | null
}) {
  const isWorktree = session.workspaceKind === 'worktree'
  if (session.projectPath === null) {
    return (
      <>
        <dt className="text-text-muted">Workspace</dt>
        <dd className="text-text-primary">Chat folder</dd>
      </>
    )
  }
  return (
    <>
      <dt className="text-text-muted">Workspace</dt>
      <dd className="flex min-w-0 items-center gap-1.5 text-text-primary">
        {isWorktree ? (
          <Split aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
        ) : (
          <GitBranch aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
        )}
        <span className="min-w-0 truncate font-mono">
          {gitBranch ?? (isWorktree ? 'Worktree' : 'Local checkout')}
        </span>
        <span className="shrink-0 text-text-muted">{isWorktree ? '(worktree)' : '(local)'}</span>
      </dd>
    </>
  )
}

function InspectorHiveRow({
  session,
  workerAttention,
  onOpenHive,
}: {
  readonly session: SessionSummary
  readonly workerAttention: QueenWorkerAttention
  readonly onOpenHive: () => void
}) {
  const queenWorkers = session.lineage?.role === 'queen' ? session.lineage.directWorkerCount : 0
  if (queenWorkers === 0) return null
  return (
    <>
      <dt className="text-text-muted">Hive</dt>
      <dd className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-text-primary">
          <ChessQueen aria-hidden="true" className="size-3 shrink-0 text-text-tertiary" />
          <span>{`${String(queenWorkers)} ${queenWorkers === 1 ? 'Worker' : 'Workers'}`}</span>
          {workerAttention.needYou > 0 ? (
            <span className="font-semibold text-warning">
              {`· ${String(workerAttention.needYou)} need you`}
            </span>
          ) : null}
        </span>
        <Button
          variant="unstyled"
          type="button"
          onClick={onOpenHive}
          className="inline-flex shrink-0 items-center gap-0.5 font-medium text-accent hover:underline"
        >
          <span>Open Hive</span>
          <ArrowUpRight aria-hidden="true" className="size-3" />
        </Button>
      </dd>
    </>
  )
}

function formatInspectorChangeRequest(changeRequest: SessionChangeRequestRow) {
  const prefix = changeRequest.main.provider === 'gitlab' ? '!' : '#'
  const base =
    changeRequest.main.number !== null
      ? `${prefix}${String(changeRequest.main.number)} · ${changeRequest.main.state ?? 'linked'}`
      : changeRequest.main.url
  return changeRequest.count > 1 ? `${base} (+${String(changeRequest.count - 1)} more)` : base
}

/**
 * Rich contextual Hover Inspector Card for a sidebar Session row (lazy-loaded on hover/press so
 * it adds zero bytes to the sidebar's first-load chunk).
 */
export function SessionRowHoverInspector({
  session,
  status,
  workerAttention,
  actions,
  onClose,
}: SessionRowHoverInspectorProps) {
  const gitBranch = useSessionGitBranch(session)
  const gitIndicator = useSessionGitIndicator(session)
  const worktreeDiff = useSessionWorktreeDiff(session)
  const terminalCount = useRunningTerminalCount(String(session.id))
  const changeRequest = useSidebarChangeRequestStore((state) => state.rows.get(session.id))
  const showToast = useUIStore((state) => state.showToast)
  const navigate = useNavigate()
  const popOutCommand = usePopOutRowCommand(session.id, actions)

  const closeAnd = (fn: () => void) => () => {
    onClose()
    fn()
  }

  const footerActions = [
    ...(gitBranch === null
      ? []
      : [
          {
            label: 'Copy branch',
            Icon: Copy,
            onClick: () => {
              api.copyToClipboard(gitBranch)
              showToast(`Copied branch “${gitBranch}”`)
            },
          },
        ]),
    { label: popOutCommand.label, Icon: popOutCommand.Icon, onClick: closeAnd(popOutCommand.run) },
    { label: 'Archive', Icon: Archive, onClick: closeAnd(() => actions.archive(session.id)) },
  ]

  return (
    <div
      data-qa="sidebar-row-hover-inspector"
      className="flex w-full flex-col gap-2.5 p-3 text-xs text-text-secondary"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-xs uppercase tracking-wider text-text-muted">
          Session details
        </span>
        <span className="font-semibold text-xs" style={{ color: status.stateColorVar }}>
          {status.isInFlight ? (
            <>
              <span>{status.phase ?? status.stateLabel}</span>
              <SessionLiveDuration startedAt={status.runStartedAt} />
            </>
          ) : (
            formatInspectorStatusText(status)
          )}
        </span>
      </div>

      <p className="font-semibold text-sm text-text-primary leading-snug">{session.title}</p>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
        <InspectorWorkspaceRow session={session} gitBranch={gitBranch} />

        {worktreeDiff !== null || gitIndicator.label !== '' ? (
          <>
            <dt className="text-text-muted">Git state</dt>
            <dd className="flex items-center gap-2 font-mono tabular-nums">
              {worktreeDiff !== null ? (
                <span className="inline-flex items-center gap-1">
                  <span className="text-diff-add-mark">{`+${String(worktreeDiff.additions)}`}</span>
                  <span className="text-diff-remove-text">{`-${String(worktreeDiff.deletions)}`}</span>
                </span>
              ) : null}
              {gitIndicator.label !== '' ? (
                <span className="text-text-tertiary">{gitIndicator.label}</span>
              ) : null}
            </dd>
          </>
        ) : null}

        {terminalCount > 0 ? (
          <>
            <dt className="text-text-muted">Terminals</dt>
            <dd className="flex items-center gap-1 text-progress">
              <Terminal aria-hidden="true" className="size-3 shrink-0" />
              <span>{`${String(terminalCount)} running subprocess${terminalCount === 1 ? '' : 'es'}`}</span>
            </dd>
          </>
        ) : null}

        {changeRequest !== undefined ? (
          <>
            <dt className="text-text-muted">Linked</dt>
            <dd className="min-w-0 truncate text-text-primary">
              {formatInspectorChangeRequest(changeRequest)}
            </dd>
          </>
        ) : null}

        <InspectorHiveRow
          session={session}
          workerAttention={workerAttention}
          onOpenHive={closeAnd(() => openSessionHivePanel(navigate, session.id))}
        />
      </dl>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
        {footerActions.map((item) => (
          <Button
            key={item.label}
            variant="secondary"
            size="xs"
            type="button"
            onClick={item.onClick}
            className="gap-1"
          >
            <item.Icon aria-hidden="true" className="size-3" />
            <span>{item.label}</span>
          </Button>
        ))}
      </div>
    </div>
  )
}
