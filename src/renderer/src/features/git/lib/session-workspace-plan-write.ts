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

interface PendingPickEntry {
  readonly pick: symbol
  readonly picked: WorktreePlanOverride | undefined
  readonly nextPlan: SessionWorkspacePlan | undefined
  readonly settled?: boolean
}

interface PendingPickBatch {
  readonly baseline: SessionWorkspacePlan | undefined
  readonly entries: readonly PendingPickEntry[]
}

/** Ordered unconfirmed pick batches per plan key so confirmed earlier picks are never reverted. */
const pendingBatches = new Map<string, PendingPickBatch>()

const PLAN_KEYS: readonly (keyof WorktreePlanOverride)[] = [
  'workspaceKind',
  'baseRef',
  'startFromOrigin',
  'customBranch',
  'existingWorkspaceId',
  'existingWorktreePath',
]

function collectPickedKeys(entries: readonly PendingPickEntry[], extra?: WorktreePlanOverride) {
  const keys = new Set<keyof WorktreePlanOverride>()
  for (const entry of entries) {
    if (!entry.picked) continue
    for (const key of PLAN_KEYS) {
      if (Object.hasOwn(entry.picked, key)) keys.add(key)
    }
  }
  if (extra) {
    for (const key of PLAN_KEYS) {
      if (Object.hasOwn(extra, key)) keys.add(key)
    }
  }
  return keys
}

/** Names a pick on `key` as the newest one and appends it to the unconfirmed batch. */
export function beginPlanPick(
  key: string,
  picked?: WorktreePlanOverride,
  previous?: SessionWorkspacePlan,
  nextPlan?: SessionWorkspacePlan,
) {
  const pick = Symbol(key)
  const existing = pendingBatches.get(key)
  pendingBatches.set(key, {
    baseline: existing?.baseline ?? previous,
    entries: [...(existing?.entries ?? []), { pick, picked, nextPlan }],
  })
  return pick
}

/** Advances the batch past a confirmed pick so later refusals never undo already-persisted picks. */
export function confirmPlanPick(key: string, pick: symbol) {
  const batch = pendingBatches.get(key)
  if (!batch) return
  const index = batch.entries.findIndex((entry) => entry.pick === pick)
  if (index === -1) return
  const remaining = batch.entries.slice(index + 1)
  if (remaining.length === 0) {
    pendingBatches.delete(key)
    return
  }
  pendingBatches.set(key, {
    baseline: batch.entries[index]?.nextPlan ?? batch.baseline,
    entries: remaining,
  })
}

/** Drops a pick that failed with a non-refusal transport error so it cannot leak into later rollbacks. */
export function settlePlanPick(key: string, pick: symbol) {
  const batch = pendingBatches.get(key)
  if (!batch) return
  const remaining = batch.entries.filter((entry) => entry.pick !== pick)
  if (remaining.every((entry) => entry.settled)) {
    pendingBatches.delete(key)
    return
  }
  pendingBatches.set(key, { baseline: batch.baseline, entries: remaining })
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
 * The override that undoes a refused pick and any earlier unconfirmed picks in the same batch.
 * Null when a newer pick is still in flight so a late refusal never reverts a newer choice.
 */
export function refusedPickRollback(input: {
  readonly key: string
  readonly pick: symbol
  readonly picked: WorktreePlanOverride
  readonly previous: SessionWorkspacePlan
}) {
  const batch = pendingBatches.get(input.key)
  if (!batch) return null
  if (batch.entries.at(-1)?.pick !== input.pick) {
    pendingBatches.set(input.key, {
      baseline: batch.baseline,
      entries: batch.entries.map((entry) =>
        entry.pick === input.pick ? { ...entry, settled: true } : entry,
      ),
    })
    return null
  }
  pendingBatches.delete(input.key)
  const keys = collectPickedKeys(batch.entries, input.picked)
  return rollbackForKeys(keys, batch.baseline ?? input.previous)
}
