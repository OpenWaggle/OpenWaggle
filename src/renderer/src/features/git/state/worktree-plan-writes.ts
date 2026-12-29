import type { SessionId } from '@shared/types/brand'
import { draftWorktreePlanKey, PROJECTLESS_DRAFT_WORKTREE_PLAN_KEY } from './worktree-plan-store'

/**
 * The composer strip's plan key, which the strip writes its picks under and the send path reads
 * before sending. One definition, so a pick and the send that follows it can never address
 * different keys.
 */
export function worktreePlanKey(input: {
  readonly sessionId: SessionId | null
  readonly projectPath: string | null
  readonly isFirstMessage: boolean
}) {
  if (input.sessionId) return String(input.sessionId)
  if (input.projectPath) return draftWorktreePlanKey(input.projectPath)
  return input.isFirstMessage ? PROJECTLESS_DRAFT_WORKTREE_PLAN_KEY : ''
}

/** Plan writes still travelling to the Host, serialized per plan key. */
const pendingWrites = new Map<string, Promise<void>>()

function forgetWhenSettled(key: string, settled: Promise<void>) {
  void settled.then(() => {
    if (pendingWrites.get(key) === settled) pendingWrites.delete(key)
  })
}

/**
 * Track the Host write a plan pick started. A pick on an existing Session is a Session Control
 * handoff, so the plan the Host knows changes a round trip later.
 */
export function trackWorktreePlanWrite(key: string, write: Promise<unknown>) {
  if (!key) return
  const settled = write.then(
    () => undefined,
    () => undefined,
  )
  pendingWrites.set(key, settled)
  forgetWhenSettled(key, settled)
}

/**
 * Enqueues a Host plan write so back-to-back picks in the same render frame (for example
 * committing a custom branch name right before picking a base branch) execute in pick order
 * instead of racing out-of-order handoffs.
 */
export function enqueueWorktreePlanWrite(key: string, start: () => Promise<unknown>) {
  if (!key) return start()
  const prior = pendingWrites.get(key)
  const run = prior ? prior.then(start, start) : start()
  trackWorktreePlanWrite(key, run)
  return run
}

/**
 * The pick still travelling to the Host for this plan key, if any. A send must not reach the Host
 * before it: the first worktree is born from the base ref the Host has recorded, so a send that
 * overtakes a pick forks from the previous ref, and the branch the user chose appeared to be
 * ignored.
 */
export function pendingWorktreePlanWrite(key: string) {
  return pendingWrites.get(key)
}
