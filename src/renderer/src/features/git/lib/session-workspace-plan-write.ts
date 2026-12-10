import type { SessionId } from '@shared/types/brand'
import type { WorkspaceKind } from '@shared/types/git'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import type { WorktreePlanOverride } from '@/features/git/state/worktree-plan-store'
import { api } from '@/shared/lib/ipc'
import { sessionHandoffRefusalMessage } from '@/shared/lib/session-handoff-refusal'

export interface SessionWorkspacePlan {
  readonly workspaceKind: WorkspaceKind
  readonly baseRef: string | null
  readonly startFromOrigin: boolean
}

/** A handoff the Session Host refused; its message is the sentence the person reads. */
export class SessionWorkspacePlanRefusal extends Error {
  override readonly name = 'SessionWorkspacePlanRefusal'
}

/**
 * Records a composer pick on an existing Session: a Session Control handoff to the local checkout
 * or a new worktree. Rejects with a `SessionWorkspacePlanRefusal` when the Host refuses it.
 */
export async function writeSessionWorkspacePlan(sessionId: SessionId, plan: SessionWorkspacePlan) {
  const requestId = crypto.randomUUID()
  const response = await api.mutateSessionControl({
    contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
    requestId,
    idempotencyKey: requestId,
    command: {
      operation: 'handoff',
      sessionId,
      workspace:
        plan.workspaceKind === 'local'
          ? { mode: 'local' }
          : {
              mode: 'new-worktree',
              ...(plan.baseRef ? { baseRef: plan.baseRef } : {}),
              ...(plan.startFromOrigin ? { startFromOrigin: true } : {}),
            },
    },
  })
  if (response.outcome.effect === 'rejected') {
    throw new SessionWorkspacePlanRefusal(sessionHandoffRefusalMessage(response.outcome))
  }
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
  } satisfies WorktreePlanOverride
}
