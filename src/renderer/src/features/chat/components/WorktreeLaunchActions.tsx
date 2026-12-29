import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { ChevronRight, Laptop, RotateCcw, Split, Terminal, X } from 'lucide-react'
import { useState } from 'react'
import { clearActiveActionOutputView, useTerminalStore } from '@/features/terminal'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { isLocalLaunch } from '../lib/launch-stopped-at-setup'
import { cancelFirstSend, retryFirstSend } from '../lib/worktree-launch-recovery'
import { formatLaunchDuration, launchTotalDurationMs } from '../lib/worktree-launch-steps'
import { WorktreeLaunchDetails } from './WorktreeLaunchDetails'

function openWorktreeTerminal(sessionId: string, worktreePath: string) {
  clearActiveActionOutputView(sessionId)
  const store = useTerminalStore.getState()
  for (const tab of store.groups[sessionId]?.tabs ?? []) {
    const pane = tab.panes.find((candidate) => candidate.cwd === worktreePath)
    if (pane) {
      store.setActiveTab(sessionId, tab.id)
      store.setActivePane(sessionId, tab.id, pane.terminalId)
      store.setPanelOpen(sessionId, true)
      return
    }
  }
  store.createTerminal(sessionId, worktreePath)
  store.setPanelOpen(sessionId, true)
}

function ActionButton({
  children,
  disabled,
  onClick,
}: {
  readonly children: React.ReactNode
  readonly disabled: boolean
  readonly onClick: () => void
}) {
  return (
    <Button
      variant="unstyled"
      className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-text-tertiary transition-colors hover:bg-bg-hover hover:text-text-secondary disabled:opacity-50"
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {children}
    </Button>
  )
}

export function useLaunchRecoveryAction() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  function run(action: () => Promise<void>) {
    setPending(true)
    setError(null)
    void action()
      .catch((actionError: unknown) => {
        // The Host's reason, without Electron's "Error invoking remote method" words before it.
        setError(ipcErrorMessage(actionError))
      })
      .finally(() => setPending(false))
  }
  return { pending, error, run }
}

const WORKTREE_READY_STAGES: ReadonlySet<WorktreeLaunchSnapshot['stage']> = new Set([
  'worktree-created',
  'running-setup',
  'starting-task',
])

export function LaunchRecoveryActions({
  sessionId,
  launch,
  recovery,
}: {
  readonly sessionId: string
  readonly launch: WorktreeLaunchSnapshot
  readonly recovery: ReturnType<typeof useLaunchRecoveryAction>
}) {
  const local = isLocalLaunch(launch)
  const worktreePath = launch.worktreePath
  const canOpenTerminal = !local && Boolean(worktreePath) && WORKTREE_READY_STAGES.has(launch.stage)
  return (
    <div className="flex flex-wrap items-center gap-1">
      {canOpenTerminal && worktreePath ? (
        <ActionButton
          disabled={recovery.pending}
          onClick={() => openWorktreeTerminal(sessionId, worktreePath)}
        >
          <Terminal aria-hidden="true" className="size-3.5" /> Open terminal
        </ActionButton>
      ) : null}
      {launch.status === 'failed' && (
        <ActionButton
          disabled={recovery.pending}
          onClick={() => recovery.run(() => retryFirstSend(sessionId))}
        >
          <RotateCcw aria-hidden="true" className="size-3.5" /> Retry
        </ActionButton>
      )}
      {/* A local launch is already local; only a worktree launch can fall back to the checkout. */}
      {local ? null : (
        <ActionButton
          disabled={recovery.pending}
          onClick={() => recovery.run(() => retryFirstSend(sessionId, true))}
        >
          <Laptop aria-hidden="true" className="size-3.5" /> Work locally
        </ActionButton>
      )}
      <ActionButton
        disabled={recovery.pending}
        onClick={() => recovery.run(() => cancelFirstSend(sessionId))}
      >
        <X aria-hidden="true" className="size-3.5" /> Cancel
      </ActionButton>
    </div>
  )
}

export function WorktreeCreatedTrace({ launch }: { readonly launch: WorktreeLaunchSnapshot }) {
  const [showDetails, setShowDetails] = useState(false)
  const duration = formatLaunchDuration(launchTotalDurationMs(launch, launch.updatedAt))
  return (
    <section aria-label="Worktree created" className="text-text-tertiary">
      <Button
        variant="unstyled"
        aria-expanded={showDetails}
        className="flex flex-wrap items-center gap-2 text-xs transition-colors hover:text-text-secondary"
        onClick={() => setShowDetails((current) => !current)}
        type="button"
      >
        <ChevronRight
          aria-hidden="true"
          className={`size-3 transition-transform ${showDetails ? 'rotate-90' : ''}`}
        />
        <Split aria-hidden="true" className="size-3.5" />
        <span>Worktree created</span>
        {launch.branch ? (
          <span className="rounded bg-bg-tertiary px-1.5 py-0.5 font-mono text-xs text-text-secondary">
            {launch.branch}
          </span>
        ) : null}
        {duration ? (
          <span className="font-mono text-xs tabular-nums text-text-muted">{duration}</span>
        ) : null}
      </Button>
      {showDetails && (
        <div className="ml-5 mt-2 border-l border-border pl-3">
          <WorktreeLaunchDetails launch={launch} />
        </div>
      )}
    </section>
  )
}
