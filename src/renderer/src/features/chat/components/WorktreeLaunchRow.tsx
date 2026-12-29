import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import { ChevronRight, Laptop, Split } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { WorkspaceSetupState } from '@/features/project-actions'
import { Button } from '@/shared/ui/Button'
import { useLaunchSetupState } from '../hooks/useLaunchSetupState'
import { isLocalLaunch, launchStoppedAtSetup } from '../lib/launch-stopped-at-setup'
import { LAUNCH_SETUP_VIEW } from '../lib/worktree-launch-setup'
import {
  formatLaunchDuration,
  type LaunchStepView,
  launchStepAnnouncement,
  launchStepViews,
  launchTotalDurationMs,
} from '../lib/worktree-launch-steps'
import { useChatDisplayText } from './ChatDisplayPathContext'
import {
  LaunchRecoveryActions,
  useLaunchRecoveryAction,
  WorktreeCreatedTrace,
} from './WorktreeLaunchActions'
import { WorktreeLaunchDetails, WorktreeSetupOutputTail } from './WorktreeLaunchDetails'
import { WorktreeStep } from './WorktreeLaunchStep'

const LIVE_DURATION_TICK_MS = 250

interface WorktreeLaunchRowProps {
  readonly sessionId: string
  readonly launch: WorktreeLaunchSnapshot
}

function useLiveLaunchNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), LIVE_DURATION_TICK_MS)
    return () => window.clearInterval(timer)
  }, [running])
  return now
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

function WorktreeProgressSteps({
  launch,
  steps,
  worktreeCreated,
  now,
}: {
  readonly launch: WorktreeLaunchSnapshot
  readonly steps: readonly LaunchStepView[] | null
  readonly worktreeCreated: boolean
  readonly now: number
}) {
  if (steps) {
    return (
      <>
        {steps.map((step) => (
          <WorktreeStep
            key={step.key}
            label={step.label}
            state={step.state}
            now={now}
            settledAt={launch.updatedAt}
            {...(step.startedAt === undefined ? {} : { startedAt: step.startedAt })}
            {...(step.completedAt === undefined ? {} : { completedAt: step.completedAt })}
            {...(step.progressPercentage === undefined
              ? {}
              : { progressPercentage: step.progressPercentage })}
          />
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
      <WorktreeStep
        label="Checking out files"
        state={stepState(launch, 'checking-out-files')}
        {...(launch.progressPercentage === undefined
          ? {}
          : { progressPercentage: launch.progressPercentage })}
      />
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

function resolveProgressAnnouncement(input: {
  readonly launch: WorktreeLaunchSnapshot
  readonly setup: WorkspaceSetupState | null
  readonly steps: readonly LaunchStepView[] | null
  readonly heading: string
  readonly worktreeCreated: boolean
  readonly displayErrorMessage: string
}) {
  if (input.setup) return `${input.heading}: ${input.displayErrorMessage}`
  if (input.steps) {
    return launchStepAnnouncement(input.steps, input.heading, input.displayErrorMessage)
  }
  return worktreeProgressAnnouncement(
    input.launch,
    input.worktreeCreated,
    input.displayErrorMessage,
  )
}

/** A refused Retry that restored the launch with the same sentence says nothing new. */
function newActionError(error: string | null, launch: WorktreeLaunchSnapshot) {
  return error === null || error === launch.errorMessage ? '' : error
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
  const now = useLiveLaunchNow(launch.status === 'running')
  const worktreeCreated = launch.stage === 'worktree-created' || launch.stage === 'starting-task'
  const steps = launchStepViews(launch, setup)
  const heading = launchHeading(launch, setup)
  const totalDuration = formatLaunchDuration(launchTotalDurationMs(launch, now))
  const message = (setup && LAUNCH_SETUP_VIEW[setup].message) ?? launch.errorMessage ?? ''
  const displayErrorMessage = useChatDisplayText(message)
  const displayActionError = useChatDisplayText(newActionError(recovery.error, launch))
  const progressAnnouncement = resolveProgressAnnouncement({
    launch,
    setup,
    steps,
    heading,
    worktreeCreated,
    displayErrorMessage,
  })
  const HeadingIcon = isLocalLaunch(launch) ? Laptop : Split
  const outputTail =
    launch.stage === 'running-setup' || launch.status === 'failed'
      ? launch.setupOutputTail
      : undefined

  return (
    <section aria-label={heading} className="space-y-2 text-text-secondary">
      <p aria-live="polite" className="sr-only" role="status">
        {progressAnnouncement}
      </p>
      <div className="flex items-center justify-between gap-2 px-0.5 text-xs text-text-tertiary">
        <div className="flex items-center gap-2">
          <HeadingIcon aria-hidden="true" className="size-3.5" />
          <span>{heading}</span>
        </div>
        {totalDuration ? (
          <span className="font-mono text-xs tabular-nums text-text-muted">{totalDuration}</span>
        ) : null}
      </div>
      <div className="rounded-2xl border border-border-light bg-bg-secondary/50 px-4 py-3.5">
        <div className="space-y-2.5">
          <WorktreeProgressSteps
            launch={launch}
            steps={steps}
            worktreeCreated={worktreeCreated}
            now={now}
          />
        </div>
        <WorktreeSetupOutputTail lines={outputTail} />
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
          <div className="mt-2 border-t border-border pt-2">
            <WorktreeLaunchDetails launch={launch} />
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
