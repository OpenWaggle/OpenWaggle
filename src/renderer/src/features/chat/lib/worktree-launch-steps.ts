import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'

/** `waiting`: the launch stopped at a step that waits for the person, such as setup to check. */
export type LaunchStepState = 'pending' | 'active' | 'complete' | 'failed' | 'waiting'

export interface LaunchStepView {
  readonly key: string
  readonly label: string
  readonly state: LaunchStepState
}

const FINAL_STEP_LABEL = 'Starting task'
const SETUP_STAGE = 'running-setup'
const SETUP_WAITING_LABEL = 'Project setup is waiting to be checked'

/**
 * Whether a launch that stopped got as far as the worktree's setup, so its Workspace setup's own
 * state can say why it stopped.
 */
export function launchStoppedAtSetup(launch: WorktreeLaunchSnapshot) {
  return (
    launch.status === 'failed' &&
    !isLocalLaunch(launch) &&
    (launch.stage === 'worktree-created' || launch.stage === SETUP_STAGE)
  )
}

export function isLocalLaunch(launch: WorktreeLaunchSnapshot) {
  return launch.environment === 'local'
}

function openStepState(launch: WorktreeLaunchSnapshot) {
  if (launch.status === 'complete') return 'complete' as const
  return launch.status === 'failed' ? ('failed' as const) : ('active' as const)
}

/**
 * The visible steps of a launch, Codex-style: every step the Host reported in start order, then
 * "Starting task". A step without `completedAt` is still running, so the local branch sync and the
 * MCP connections can both spin at once. "Starting task" becomes current once no step is open.
 *
 * Returns null for a snapshot without labelled steps (an older Host, or recovery state persisted
 * by an older renderer); the caller keeps the original two-stage presentation for those.
 *
 * `setupWaiting`: the launch stopped because its setup waits to be checked. Nothing failed, so
 * the setup step says it is waiting, closed or not, and "Starting task" has not started.
 */
export function launchStepViews(launch: WorktreeLaunchSnapshot, setupWaiting = false) {
  const steps = launch.steps ?? []
  if (steps.length === 0 && !setupWaiting) return null
  const views: LaunchStepView[] = steps.map((step) => ({
    key: `${step.stage}:${String(step.startedAt)}`,
    ...(setupWaiting && step.stage === SETUP_STAGE
      ? { label: SETUP_WAITING_LABEL, state: 'waiting' as const }
      : {
          label: step.label,
          state: step.completedAt === undefined ? openStepState(launch) : ('complete' as const),
        }),
  }))
  if (setupWaiting && !steps.some((step) => step.stage === SETUP_STAGE)) {
    views.push({ key: SETUP_STAGE, label: SETUP_WAITING_LABEL, state: 'waiting' })
  }
  const anyOpen = steps.some((step) => step.completedAt === undefined)
  const finalState: LaunchStepState =
    launch.status === 'complete'
      ? 'complete'
      : anyOpen || setupWaiting
        ? 'pending'
        : openStepState(launch)
  return [
    ...views,
    { key: 'starting-task', label: FINAL_STEP_LABEL, state: finalState },
  ] satisfies readonly LaunchStepView[]
}

/** The sentence a screen reader hears for the step in progress, or for the stop: a failure or a wait. */
export function launchStepAnnouncement(
  steps: readonly LaunchStepView[],
  failureLabel: string,
  displayErrorMessage: string,
) {
  const stopped = steps.find((step) => step.state === 'failed' || step.state === 'waiting')
  if (stopped) return `${failureLabel}${displayErrorMessage ? `: ${displayErrorMessage}` : ''}`
  // Parallel steps run together, so every one in progress is announced, not just the first.
  const active = steps.filter((step) => step.state === 'active').map((step) => step.label)
  return active.length > 0 ? active.join(', ') : FINAL_STEP_LABEL
}
