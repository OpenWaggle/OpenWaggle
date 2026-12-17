import * as Effect from 'effect/Effect'
import { claimKeptWorktreeNotices as claimHeldKeptWorktreeNotices } from '../session-host/kept-worktree-notices'
import { requireArgCount } from './host-ui-session-operation-validation'

/**
 * `sessions:claim-kept-worktree-notices`: the worktrees Session deletion recovery kept because
 * their project folder no longer exists (#634). The window that claims them names them, so each
 * is answered once.
 */
export function claimKeptWorktreeNotices(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 0)
    return claimHeldKeptWorktreeNotices()
  })
}
