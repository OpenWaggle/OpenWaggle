import * as Effect from 'effect/Effect'
import {
  acknowledgeKeptWorktreeNotices as acknowledgeHeldKeptWorktreeNotices,
  claimKeptWorktreeNotices as claimHeldKeptWorktreeNotices,
} from '../session-host/kept-worktree-notices'
import { requireArgCount, requiredString } from './host-ui-session-operation-validation'

/**
 * `sessions:claim-kept-worktree-notices`: the worktrees Session deletion recovery kept because
 * their project folder no longer exists (#634). The window that claims them names them, then
 * acknowledges the claim, so each is named once even when a window reloads in between.
 */
export function claimKeptWorktreeNotices(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 0)
    return claimHeldKeptWorktreeNotices()
  })
}

/** `sessions:acknowledge-kept-worktree-notices`: the window named the worktrees it claimed. */
export function acknowledgeKeptWorktreeNotices(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const claimId = yield* requiredString(args[0], 'claimId')
    return acknowledgeHeldKeptWorktreeNotices(claimId)
  })
}
