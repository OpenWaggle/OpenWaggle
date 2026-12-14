import type { BackgroundRunSnapshot, WorktreeLaunchSnapshot } from '@shared/types/background-run'
import type { SessionId } from '@shared/types/brand'

type WorktreeLaunchSourceSnapshot = Pick<BackgroundRunSnapshot, 'sessionId' | 'worktreeLaunch'>

export function launchesFromSnapshots(snapshots: readonly (WorktreeLaunchSourceSnapshot | null)[]) {
  const launches = new Map<SessionId, WorktreeLaunchSnapshot>()
  for (const snapshot of snapshots) {
    if (snapshot?.worktreeLaunch) launches.set(snapshot.sessionId, snapshot.worktreeLaunch)
  }
  return launches
}

export function mergeLatestLaunches(
  ...sources: readonly ReadonlyMap<SessionId, WorktreeLaunchSnapshot>[]
) {
  const launches = new Map<SessionId, WorktreeLaunchSnapshot>()
  for (const source of sources) {
    for (const [sessionId, launch] of source) {
      const existing = launches.get(sessionId)
      if (!existing || launch.updatedAt >= existing.updatedAt) launches.set(sessionId, launch)
    }
  }
  return launches
}

const INTERRUPTED_WORKTREE_LAUNCH_MESSAGE =
  'The worktree launch was interrupted before the task was delivered. Retry, work locally, or cancel to restore the draft.'
// A local launch has no worktree to abandon, and its card offers no Work locally action.
const INTERRUPTED_LOCAL_LAUNCH_MESSAGE =
  'Starting the session was interrupted before the task was delivered. Retry, or cancel to restore the draft.'

/**
 * Whether the renderer failed this launch itself ({@link interruptedFirstSendLaunch}): its
 * sentence says nothing of the cause, so the Run's own error still has to be shown under it.
 */
export function isInterruptedFirstSendLaunch(launch: WorktreeLaunchSnapshot) {
  return (
    launch.status === 'failed' &&
    (launch.errorMessage === INTERRUPTED_WORKTREE_LAUNCH_MESSAGE ||
      launch.errorMessage === INTERRUPTED_LOCAL_LAUNCH_MESSAGE)
  )
}

export function interruptedFirstSendLaunch(launch: WorktreeLaunchSnapshot | undefined) {
  if (launch?.status === 'failed') return launch
  const now = Date.now()
  const message =
    launch?.environment === 'local'
      ? INTERRUPTED_LOCAL_LAUNCH_MESSAGE
      : INTERRUPTED_WORKTREE_LAUNCH_MESSAGE
  return {
    ...launch,
    status: 'failed',
    stage: launch?.stage ?? 'preparing-workspace',
    startedAt: launch?.startedAt ?? now,
    updatedAt: now,
    details: launch ? [...launch.details, message] : [message],
    errorMessage: message,
  } satisfies WorktreeLaunchSnapshot
}
