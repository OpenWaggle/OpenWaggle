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

/** The newest pick on each plan key, so only the newest one's refusal puts the row back. */
const latestPicks = new Map<string, symbol>()

/** Names a pick on `key` as the newest one. */
export function beginPlanPick(key: string) {
  const pick = Symbol(key)
  latestPicks.set(key, pick)
  return pick
}

/**
 * The override that undoes a refused pick: the fields it wrote, as they were before it. Null when
 * the person picked again since, so a refusal that arrives late never undoes a newer pick.
 */
export function refusedPickRollback(input: {
  readonly key: string
  readonly pick: symbol
  readonly picked: WorktreePlanOverride
  readonly previous: SessionWorkspacePlan
}) {
  const { picked, previous } = input
  if (latestPicks.get(input.key) !== input.pick) return null
  latestPicks.delete(input.key)
  return {
    ...(Object.hasOwn(picked, 'workspaceKind') ? { workspaceKind: previous.workspaceKind } : {}),
    ...(Object.hasOwn(picked, 'baseRef') ? { baseRef: previous.baseRef } : {}),
    ...(Object.hasOwn(picked, 'startFromOrigin')
      ? { startFromOrigin: previous.startFromOrigin }
      : {}),
    ...(Object.hasOwn(picked, 'customBranch')
      ? { customBranch: previous.customBranch ?? null }
      : {}),
    ...(Object.hasOwn(picked, 'existingWorkspaceId')
      ? { existingWorkspaceId: previous.existingWorkspaceId ?? null }
      : {}),
    ...(Object.hasOwn(picked, 'existingWorktreePath')
      ? { existingWorktreePath: previous.existingWorktreePath ?? null }
      : {}),
  } satisfies WorktreePlanOverride
}
