import { isWorkspaceSetupBlockedMessage } from '@shared/domain/workspace-setup-messages'
import type { WorktreeLaunchSnapshot } from '@shared/types/background-run'

/**
 * Kept apart from `worktree-launch-steps.ts` so that a surface in the initial renderer graph (the
 * Parallel Waggle cards) can ask this without pulling the launch row's step views in with it.
 */
export const SETUP_STAGE = 'running-setup'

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
