import type { WorktreeLaunchSnapshot, WorktreeLaunchStep } from '@shared/types/background-run'
import type { WorkspaceSetupState } from '@/features/project-actions'
import { SETUP_STAGE } from './launch-stopped-at-setup'
import { LAUNCH_SETUP_VIEW } from './worktree-launch-setup'

/** `waiting`: the launch stopped at a step that waits for the person, such as setup to check. */
export type LaunchStepState = 'pending' | 'active' | 'complete' | 'failed' | 'waiting'

export interface LaunchStepView {
  readonly key: string
  readonly stage: WorktreeLaunchStep['stage']
  readonly label: string
  readonly state: LaunchStepState
  readonly startedAt?: number
  readonly completedAt?: number
  readonly progressPercentage?: number
}

const FINAL_STEP_LABEL = 'Starting task'
const MS_PER_TENTH_SECOND = 100
const TENTHS_PER_SECOND = 10
const SECONDS_PER_MINUTE = 60
const TENTHS_PER_MINUTE = SECONDS_PER_MINUTE * TENTHS_PER_SECOND
const MIN_DISPLAY_DURATION_MS = 100

/** Formats an elapsed launch or step duration concisely (e.g. `0.8s`, `4.2s`, `1m 12s`). */
export function formatLaunchDuration(ms: number) {
  if (!Number.isFinite(ms) || ms < MIN_DISPLAY_DURATION_MS) return ''
  const roundedTenths = Math.round(ms / MS_PER_TENTH_SECOND)
  if (roundedTenths < TENTHS_PER_MINUTE) {
    return `${(roundedTenths / TENTHS_PER_SECOND).toFixed(1)}s`
  }
  const totalSeconds = Math.floor(roundedTenths / TENTHS_PER_SECOND)
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE)
  const seconds = totalSeconds % SECONDS_PER_MINUTE
  return `${String(minutes)}m ${String(seconds)}s`
}

/** Total elapsed launch duration in ms (live while running, frozen once complete or failed). */
export function launchTotalDurationMs(launch: WorktreeLaunchSnapshot, now: number) {
  if (launch.durationMs !== undefined && launch.durationMs >= 0) return launch.durationMs
  const end = launch.status === 'running' ? Math.max(now, launch.updatedAt) : launch.updatedAt
  return Math.max(0, end - launch.startedAt)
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
  const views: LaunchStepView[] = steps.map((step) => {
    const state =
      setupStep && step.stage === SETUP_STAGE
        ? setupStep.state
        : step.completedAt === undefined
          ? openStepState(launch)
          : ('complete' as const)
    const label = setupStep && step.stage === SETUP_STAGE ? setupStep.label : step.label
    const progressPercentage =
      step.stage === 'checking-out-files' &&
      state === 'active' &&
      launch.progressPercentage !== undefined
        ? launch.progressPercentage
        : undefined
    return {
      key: `${step.stage}:${String(step.startedAt)}`,
      stage: step.stage,
      label,
      state,
      startedAt: step.startedAt,
      ...(step.completedAt === undefined ? {} : { completedAt: step.completedAt }),
      ...(progressPercentage === undefined ? {} : { progressPercentage }),
    }
  })
  if (setupStep && !steps.some((step) => step.stage === SETUP_STAGE)) {
    views.push({ key: SETUP_STAGE, stage: SETUP_STAGE, ...setupStep })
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
    { key: 'starting-task', stage: 'starting-task', label: FINAL_STEP_LABEL, state: finalState },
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
