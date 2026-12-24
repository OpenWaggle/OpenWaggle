import {
  type AgentAuthorizationScopeKey,
  authorizationScopeKeyId,
  type ScopedAuthorizationGrant,
} from '@shared/types/agent-authorization-grants'
import type { SessionId } from '@shared/types/brand'

/*
 * A module of its own: the desktop window clears a deleted Session's grants (`session-cleanup.ts`)
 * and must not reach the pull request tools, the agent kernel or the git services to do it
 * (`gui-composition-root.unit.test.ts`). The standing grants are in `agent-authorization-grants.ts`.
 */

/**
 * Session-scoped grants.
 *
 * In memory only, mirroring Codex's `sess.services.tool_approvals`. A session grant must not outlive
 * the session, so persisting it would quietly turn "allow for this session" into "allow forever".
 */
const sessionGrants = new Map<SessionId, Map<string, ScopedAuthorizationGrant>>()

/** Records a grant for the rest of this session only. */
export function grantForSession(
  sessionId: SessionId,
  key: AgentAuthorizationScopeKey,
  grantedAt = Date.now(),
) {
  const existing = sessionGrants.get(sessionId) ?? new Map<string, ScopedAuthorizationGrant>()
  existing.set(authorizationScopeKeyId(key), {
    requester: key.requester,
    requesterId: key.requesterId,
    capability: key.capability,
    ...(key.resource === undefined ? {} : { resource: key.resource }),
    grantedAt,
  })
  sessionGrants.set(sessionId, existing)
}

/** Every session grant held for a session. */
export function listSessionGrants(sessionId: SessionId) {
  const grant: readonly ScopedAuthorizationGrant[] = [
    ...(sessionGrants.get(sessionId)?.values() ?? []),
  ]
  return grant
}

/** Drops a session's grants, for session deletion and for tests. */
export function clearSessionGrants(sessionId?: SessionId) {
  if (sessionId === undefined) {
    sessionGrants.clear()
    return
  }
  sessionGrants.delete(sessionId)
}
