import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { ChevronRight, Laptop, RotateCcw, Split, X } from 'lucide-react'
import { useState } from 'react'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'
import { useLaunchSetupState } from '../hooks/useLaunchSetupState'
import type { WorkspaceSetupState } from '@/features/project-actions'
import { LAUNCH_SETUP_VIEW } from '../lib/worktree-launch-setup'
import { cancelFirstSend, retryFirstSend } from '../lib/worktree-launch-recovery'
import { isLocalLaunch, launchStoppedAtSetup } from '../lib/launch-stopped-at-setup'
import {
  type LaunchStepView,
  launchStepAnnouncement,
  launchStepViews,
} from '../lib/worktree-launch-steps'
import { useChatDisplayText, useChatDisplayTextFormatter } from './ChatDisplayPathContext'
import { WorktreeStep } from './WorktreeLaunchStep'

interface WorktreeLaunchRowProps {
  readonly sessionId: string
  readonly launch: WorktreeLaunchSnapshot
}

function stepState(
  launch: WorktreeLaunchSnapshot,
  step: 'preparing-workspace' | 'checking-out-files',
) {
  const order = ['preparing-workspace', 'checking-out-files', 'worktree-created', 'starting-task']
  const currentIndex = order.indexOf(launch.stage)
  const stepIndex = order.indexOf(step)
  if (launch.status === 'failed' && currentIndex === stepIndex) return 'failed' as const
  if (currentIndex > stepIndex || launch.status === 'complete') return 'complete' as const
  if (currentIndex === stepIndex) return 'active' as const
  return 'pending' as const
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

function WorktreeProgressSteps({
  launch,
  steps,
  worktreeCreated,
}: {
  readonly launch: WorktreeLaunchSnapshot
  readonly steps: readonly LaunchStepView[] | null
  readonly worktreeCreated: boolean
}) {
  if (steps) {
    return (
      <>
        {steps.map((step) => (
          <WorktreeStep key={step.key} label={step.label} state={step.state} />
        ))}
      </>
    )
  }
  if (worktreeCreated) {
    const startingTaskState = launch.status === 'failed' ? 'failed' : 'active'
    return (
      <>
        <WorktreeStep label="Worktree created" state="complete" />
        <WorktreeStep label="Starting task" state={startingTaskState} />
      </>
    )
  }

  return (
    <>
      <WorktreeStep label="Preparing workspace" state={stepState(launch, 'preparing-workspace')} />
      <WorktreeStep label="Checking out files" state={stepState(launch, 'checking-out-files')} />
    </>
  )
}

function worktreeProgressAnnouncement(
  launch: WorktreeLaunchSnapshot,
  worktreeCreated: boolean,
  displayErrorMessage: string,
) {
  if (launch.status === 'failed') {
    return `Worktree setup failed${displayErrorMessage ? `: ${displayErrorMessage}` : ''}`
  }
  if (worktreeCreated) return 'Starting task'
  if (launch.stage === 'checking-out-files') return 'Checking out files'
  return 'Preparing workspace'
}

function launchHeading(launch: WorktreeLaunchSnapshot, setup: WorkspaceSetupState | null) {
  if (setup) return LAUNCH_SETUP_VIEW[setup].heading
  if (isLocalLaunch(launch)) {
    return launch.status === 'failed' ? 'Session setup failed' : 'Starting session'
  }
  return launch.status === 'failed' ? 'Worktree setup failed' : 'Creating a worktree'
}

function useLaunchRecoveryAction() {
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

/** A refused Retry that restored the launch with the same sentence says nothing new. */
function newActionError(error: string | null, launch: WorktreeLaunchSnapshot) {
  return error === null || error === launch.errorMessage ? '' : error
}

function LaunchRecoveryActions({
  sessionId,
  launch,
  recovery,
}: {
  readonly sessionId: string
  readonly launch: WorktreeLaunchSnapshot
  readonly recovery: ReturnType<typeof useLaunchRecoveryAction>
}) {
  return (
    <div className="flex items-center gap-1">
      {launch.status === 'failed' && (
        <ActionButton
          disabled={recovery.pending}
          onClick={() => recovery.run(() => retryFirstSend(sessionId))}
        >
          <RotateCcw aria-hidden="true" className="size-3.5" /> Retry
        </ActionButton>
      )}
      {/* A local launch is already local; only a worktree launch can fall back to the checkout. */}
      {isLocalLaunch(launch) ? null : (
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

function LaunchDetails({ launch }: { readonly launch: WorktreeLaunchSnapshot }) {
  const formatDisplayText = useChatDisplayTextFormatter()
  return (
    <>
      {launch.details.map((detail) => (
        <div key={detail}>{formatDisplayText(detail)}</div>
      ))}
    </>
  )
}

function WorktreeCreatedTrace({ launch }: { readonly launch: WorktreeLaunchSnapshot }) {
  const [showDetails, setShowDetails] = useState(false)
  return (
    <section aria-label="Worktree created" className="text-text-tertiary">
      <Button
        variant="unstyled"
        aria-expanded={showDetails}
        className="flex items-center gap-2 text-xs transition-colors hover:text-text-secondary"
        onClick={() => setShowDetails((current) => !current)}
        type="button"
      >
        <ChevronRight
          aria-hidden="true"
          className={`size-3 transition-transform ${showDetails ? 'rotate-90' : ''}`}
        />
        <Split aria-hidden="true" className="size-3.5" />
        <span>Worktree created</span>
      </Button>
      {showDetails && (
        <div className="ml-5 mt-2 space-y-1 border-l border-border pl-3 font-mono text-xs text-text-muted">
          <LaunchDetails launch={launch} />
        </div>
      )}
    </section>
  )
}

interface LaunchCardProps {
  readonly sessionId: string
  readonly launch: WorktreeLaunchSnapshot
}

/** A launch that stopped at its setup: the setup's own state says where it stands now. */
function SetupStoppedLaunchCard(props: LaunchCardProps) {
  return <LaunchProgressCard {...props} setup={useLaunchSetupState(props.sessionId)} />
}

function LaunchProgressCard({
  sessionId,
  launch,
  setup = null,
}: LaunchCardProps & { readonly setup?: WorkspaceSetupState | null }) {
  const [showDetails, setShowDetails] = useState(false)
  const recovery = useLaunchRecoveryAction()
  const worktreeCreated = launch.stage === 'worktree-created' || launch.stage === 'starting-task'
  const steps = launchStepViews(launch, setup)
  const heading = launchHeading(launch, setup)
  // Where the setup stands replaces the sentence the launch stopped with, once it is out of date.
  const message = (setup && LAUNCH_SETUP_VIEW[setup].message) ?? launch.errorMessage ?? ''
  const displayErrorMessage = useChatDisplayText(message)
  const displayActionError = useChatDisplayText(newActionError(recovery.error, launch))
  const progressAnnouncement = setup
    ? `${heading}: ${displayErrorMessage}`
    : steps
      ? launchStepAnnouncement(steps, heading, displayErrorMessage)
      : worktreeProgressAnnouncement(launch, worktreeCreated, displayErrorMessage)
  const HeadingIcon = isLocalLaunch(launch) ? Laptop : Split

  return (
    <section aria-label={heading} className="space-y-2 text-text-secondary">
      <p aria-live="polite" className="sr-only" role="status">
        {progressAnnouncement}
      </p>
      <div className="flex items-center gap-2 px-0.5 text-xs text-text-tertiary">
        <HeadingIcon aria-hidden="true" className="size-3.5" />
        <span>{heading}</span>
      </div>
      <div className="rounded-2xl border border-border-light bg-bg-secondary/50 px-4 py-3.5">
        <div className="space-y-3">
          <WorktreeProgressSteps launch={launch} steps={steps} worktreeCreated={worktreeCreated} />
        </div>
        {displayErrorMessage && (
          <p className={`mt-3 text-xs ${setup ? 'text-text-secondary' : 'text-error-text'}`}>
            {displayErrorMessage}
          </p>
        )}
        {displayActionError && <p className="mt-3 text-xs text-error-text">{displayActionError}</p>}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="unstyled"
            aria-expanded={showDetails}
            className="inline-flex items-center gap-1.5 px-0.5 py-1 text-xs text-text-muted transition-colors hover:text-text-secondary"
            onClick={() => setShowDetails((current) => !current)}
            type="button"
          >
            <ChevronRight
              aria-hidden="true"
              className={`size-3 transition-transform ${showDetails ? 'rotate-90' : ''}`}
            />
            More details
          </Button>
          <LaunchRecoveryActions sessionId={sessionId} launch={launch} recovery={recovery} />
        </div>
        {showDetails && (
          <div className="mt-2 space-y-1 border-t border-border pt-2 font-mono text-xs text-text-muted">
            <LaunchDetails launch={launch} />
          </div>
        )}
      </div>
    </section>
  )
}

export function WorktreeLaunchRow({ sessionId, launch }: WorktreeLaunchRowProps) {
  if (launch.status !== 'complete') {
    return launchStoppedAtSetup(launch) ? (
      <SetupStoppedLaunchCard sessionId={sessionId} launch={launch} />
    ) : (
      <LaunchProgressCard sessionId={sessionId} launch={launch} />
    )
  }
  // A local launch leaves no trace: the transcript continues with the run itself.
  return isLocalLaunch(launch) ? null : <WorktreeCreatedTrace launch={launch} />
}
