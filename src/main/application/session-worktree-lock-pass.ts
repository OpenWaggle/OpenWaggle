import * as Cause from 'effect/Cause'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import { GitWorktreeService } from '../ports/git-worktree-service'
import {
  SessionWorkspaceResourceRepository,
  type WorkspaceOccupant,
} from '../ports/session-workspace-resource-repository'
import { getSessionHostEventRuntime } from '../session-host/session-host-events'
import { awaitHostBackgroundTurn, yieldToHostForeground } from './host-background-turn'

const logger = createLogger('session-worktree-lock-pass')

/** The pass waits until the Host has answered its first clients. */
export const SESSION_WORKTREE_LOCK_PASS_DELAY = Duration.minutes(1)

interface LockTarget {
  readonly projectPath: string
  readonly workingPath: string
}

/** The worktree an open Session works in, when it is a born managed worktree of a project. */
function lockTargetOf(occupant: WorkspaceOccupant) {
  const { workspace, sessionProjectPath } = occupant
  if (occupant.archived || !workspace || !sessionProjectPath) return null
  if (workspace.kind !== 'managed-worktree' || workspace.lifecycleState !== 'ready') return null
  const target: LockTarget = { projectPath: sessionProjectPath, workingPath: workspace.workingPath }
  return target
}

/**
 * Locks the worktree of every open Session that has no lock yet (ADR 0104). Worktrees made
 * before OpenWaggle locked them would otherwise wait for their Session's next Run, and an idle
 * Queen's worktree could still be removed with plain Git meanwhile. Archived Sessions' worktrees
 * are left as they are: they get the lock when a Run starts there again.
 */
export function lockOpenSessionWorktrees(isDraining: () => boolean = () => false) {
  return Effect.gen(function* () {
    const occupants = yield* (yield* SessionWorkspaceResourceRepository).listWorkspaceOccupants()
    const git = yield* GitWorktreeService
    const seen = new Set<string>()
    for (const occupant of occupants) {
      if (isDraining()) return
      const target = lockTargetOf(occupant)
      if (target === null || seen.has(target.workingPath)) continue
      seen.add(target.workingPath)
      yield* yieldToHostForeground
      yield* git.ensureSessionWorktreeLocked(target.projectPath, target.workingPath)
    }
  })
}

/** One pass, once the Host serves clients and they are quiet. */
export const runSessionWorktreeLockBackground = Effect.forkScoped(
  Effect.sleep(SESSION_WORKTREE_LOCK_PASS_DELAY).pipe(
    Effect.andThen(awaitHostBackgroundTurn),
    Effect.andThen(
      lockOpenSessionWorktrees(() => getSessionHostEventRuntime().liveness.isDraining()),
    ),
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        if (Cause.hasInterruptsOnly(cause)) return
        logger.warn('Locking open Sessions’ worktrees failed', { cause: Cause.pretty(cause) })
      }),
    ),
  ),
)
