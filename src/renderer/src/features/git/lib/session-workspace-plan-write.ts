import type { SessionId } from '@shared/types/brand'
import type { WorkspaceKind } from '@shared/types/git'
import type { WorktreePlanOverride } from '@/features/git/state/worktree-plan-store'
import { requestSessionHandoff } from '@/shared/lib/session-handoff'

export interface SessionWorkspacePlan {
  readonly workspaceKind: WorkspaceKind
  readonly baseRef: string | null
  readonly startFromOrigin: boolean
  readonly customBranch?: string | null
  readonly existingWorkspaceId?: string | null
  readonly existingWorktreePath?: string | null
}

/** A handoff the Session Host refused; its message is the sentence the person reads. */
export class SessionWorkspacePlanRefusal extends Error {
  override readonly name = 'SessionWorkspacePlanRefusal'
}

/**
 * Records a composer pick on an existing Session: a Session Control handoff to the local checkout,
 * an existing worktree, or a new worktree. Rejects with `SessionWorkspacePlanRefusal` on refusal.
 */
export async function writeSessionWorkspacePlan(sessionId: SessionId, plan: SessionWorkspacePlan) {
  const existingWorkspaceId = plan.existingWorkspaceId?.trim() || null
  const customBranch = plan.customBranch?.trim() || null
  const refusal = await requestSessionHandoff(
    sessionId,
    plan.workspaceKind === 'local'
      ? { mode: 'local' }
      : existingWorkspaceId
        ? { mode: 'existing', workspaceId: existingWorkspaceId }
        : {
            mode: 'new-worktree',
            ...(plan.baseRef ? { baseRef: plan.baseRef } : {}),
            startFromOrigin: plan.startFromOrigin,
            ...(customBranch ? { branch: customBranch } : {}),
          },
  )
  if (refusal !== null) throw new SessionWorkspacePlanRefusal(refusal)
}

interface PendingPickBatch {
  readonly latest: symbol
  readonly baseline: SessionWorkspacePlan | undefined
  readonly keys: Set<keyof WorktreePlanOverride>
}

/** Unconfirmed pick batches per plan key, so queued picks roll back atomically if all fail. */
const pendingBatches = new Map<string, PendingPickBatch>()

/** Names a pick on `key` as the newest one and records its unconfirmed keys in the current batch. */
export function beginPlanPick(
  key: string,
  picked?: WorktreePlanOverride,
  previous?: SessionWorkspacePlan,
) {
  const pick = Symbol(key)
  const existing = pendingBatches.get(key)
  const keys = existing ? new Set(existing.keys) : new Set<keyof WorktreePlanOverride>()
  if (picked) {
    if (Object.hasOwn(picked, 'workspaceKind')) keys.add('workspaceKind')
    if (Object.hasOwn(picked, 'baseRef')) keys.add('baseRef')
    if (Object.hasOwn(picked, 'startFromOrigin')) keys.add('startFromOrigin')
    if (Object.hasOwn(picked, 'customBranch')) keys.add('customBranch')
    if (Object.hasOwn(picked, 'existingWorkspaceId')) keys.add('existingWorkspaceId')
    if (Object.hasOwn(picked, 'existingWorktreePath')) keys.add('existingWorktreePath')
  }
  pendingBatches.set(key, { latest: pick, baseline: existing?.baseline ?? previous, keys })
  return pick
}

/** Clears the unconfirmed batch once a handoff lands on the Host. */
export function confirmPlanPick(key: string, pick: symbol) {
  const batch = pendingBatches.get(key)
  if (batch?.latest === pick) pendingBatches.delete(key)
}

function rollbackForKeys(
  keys: ReadonlySet<keyof WorktreePlanOverride>,
  previous: SessionWorkspacePlan,
) {
  return {
    ...(keys.has('workspaceKind') ? { workspaceKind: previous.workspaceKind } : {}),
    ...(keys.has('baseRef') ? { baseRef: previous.baseRef } : {}),
    ...(keys.has('startFromOrigin') ? { startFromOrigin: previous.startFromOrigin } : {}),
    ...(keys.has('customBranch') ? { customBranch: previous.customBranch ?? null } : {}),
    ...(keys.has('existingWorkspaceId')
      ? { existingWorkspaceId: previous.existingWorkspaceId ?? null }
      : {}),
    ...(keys.has('existingWorktreePath')
      ? { existingWorktreePath: previous.existingWorktreePath ?? null }
      : {}),
  } satisfies WorktreePlanOverride
}

/**
 * The override that undoes a refused pick (and any earlier unconfirmed picks in the same queued
 * batch). Null when the person picked again since, so a refusal arriving late never undoes a newer pick.
 */
export function refusedPickRollback(input: {
  readonly key: string
  readonly pick: symbol
  readonly picked: WorktreePlanOverride
  readonly previous: SessionWorkspacePlan
}) {
  const batch = pendingBatches.get(input.key)
  if (batch?.latest !== input.pick) return null
  pendingBatches.delete(input.key)
  const keys = new Set(batch.keys)
  if (Object.hasOwn(input.picked, 'workspaceKind')) keys.add('workspaceKind')
  if (Object.hasOwn(input.picked, 'baseRef')) keys.add('baseRef')
  if (Object.hasOwn(input.picked, 'startFromOrigin')) keys.add('startFromOrigin')
  if (Object.hasOwn(input.picked, 'customBranch')) keys.add('customBranch')
  if (Object.hasOwn(input.picked, 'existingWorkspaceId')) keys.add('existingWorkspaceId')
  if (Object.hasOwn(input.picked, 'existingWorktreePath')) keys.add('existingWorktreePath')
  return rollbackForKeys(keys, batch.baseline ?? input.previous)
}
