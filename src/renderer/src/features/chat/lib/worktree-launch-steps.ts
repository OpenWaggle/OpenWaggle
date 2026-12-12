import { isWorkspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'
import type { WorkspaceSetupState } from '@/features/project-actions'
import { LAUNCH_SETUP_VIEW } from './worktree-launch-setup'

/** `waiting`: the launch stopped at a step that waits for the person, such as setup to check. */
export type LaunchStepState = 'pending' | 'active' | 'complete' | 'failed' | 'waiting'

export interface LaunchStepView {
  readonly key: string
  readonly label: string
  readonly state: LaunchStepState
}

const FINAL_STEP_LABEL = 'Starting task'
const SETUP_STAGE = 'running-setup'

/**
 * Whether a launch stopped because the worktree's Workspace setup blocked it, so the setup's own
 * state can say where it stands. A launch that failed at the same stage for another reason, such
 * as a worktree that no longer matches its saved preparation, keeps the Host's own sentence.
 */
export function launchStoppedAtSetup(launch: WorktreeLaunchSnapshot) {
  return (
    launch.status === 'failed' &&
    !isLocalLaunch(launch) &&
    (launch.stage === 'worktree-created' || launch.stage === SETUP_STAGE) &&
    isWorkspaceSetupBlockedMessage(launch.errorMessage ?? '')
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
 * `setup`: where the setup of a launch that stopped at it stands now (`workspaceSetupState`). Nothing
 * failed, so the setup step says so, whatever the Host reported for it, and "Starting task" has
 * not started.
 */
export function launchStepViews(
  launch: WorktreeLaunchSnapshot,
  setup: WorkspaceSetupState | null = null,
) {
  const steps = launch.steps ?? []
  if (steps.length === 0 && setup === null) return null
  const setupStep = setup === null ? null : LAUNCH_SETUP_VIEW[setup].step
  const views: LaunchStepView[] = steps.map((step) => ({
    key: `${step.stage}:${String(step.startedAt)}`,
    ...(setupStep && step.stage === SETUP_STAGE
      ? setupStep
      : {
          label: step.label,
          state: step.completedAt === undefined ? openStepState(launch) : ('complete' as const),
        }),
  }))
  if (setupStep && !steps.some((step) => step.stage === SETUP_STAGE)) {
    views.push({ key: SETUP_STAGE, ...setupStep })
  }
  const anyOpen = steps.some((step) => step.completedAt === undefined)
  const finalState: LaunchStepState =
    launch.status === 'complete'
      ? 'complete'
      : anyOpen || setup !== null
        ? 'pending'
        : openStepState(launch)
  return [
    ...views,
    { key: 'starting-task', label: FINAL_STEP_LABEL, state: finalState },
  ] satisfies readonly LaunchStepView[]
}

/** The sentence a screen reader hears for the step in progress, or for the failure. */
export function launchStepAnnouncement(
  steps: readonly LaunchStepView[],
  failureLabel: string,
  displayErrorMessage: string,
) {
  const failed = steps.find((step) => step.state === 'failed')
  if (failed) return `${failureLabel}${displayErrorMessage ? `: ${displayErrorMessage}` : ''}`
  // Parallel steps run together, so every one in progress is announced, not just the first.
  const active = steps.filter((step) => step.state === 'active').map((step) => step.label)
  return active.length > 0 ? active.join(', ') : FINAL_STEP_LABEL
}
