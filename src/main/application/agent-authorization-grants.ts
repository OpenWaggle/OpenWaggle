import {
  type AgentAuthorizationScopeKey,
  authorizationScopeKeyId,
  findMatchingGrant,
  PULL_REQUEST_REQUESTER_ID,
  type ScopedAuthorizationGrant,
} from '@shared/types/agent-authorization-grants'
import type { SessionId } from '@shared/types/brand'
import { loadPullRequestTools } from '../adapters/pi/pull-request-tools/pull-request-tools-extension'
import { sessionHostStateRoot } from '../boot/session-host-layout'
import {
  grantProjectAuthorization,
  listProjectAuthorizationGrants,
  revokeProjectAuthorization,
} from '../config/project-config'
import { appPaths } from '../host-shell/app-paths'
import { createLogger } from '../logger'

const logger = createLogger('agent-authorization-grants')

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

export type AuthorizationGrantSource = 'session' | 'project' | 'machine'

export interface MatchedAuthorizationGrant {
  readonly source: AuthorizationGrantSource
  readonly grant: ScopedAuthorizationGrant
}

/**
 * The pull request writes' approvals over this machine's file, in the Session Host's state folder.
 * Their rules load with the pull request tools' module (ADR 0101), which a built app keeps in a
 * file beside the main bundle; a pull request write asks only from that module, once it loaded.
 */
export async function pullRequestGrants() {
  return (await loadPullRequestTools()).pullRequestGrants(sessionHostStateRoot(appPaths.userData()))
}

/**
 * Finds a grant that already covers a request, session scope first. A pull request write's is
 * found by the pull request tools' rules (`pullRequestGrants`).
 *
 * Reads project grants from disk on every call rather than caching, so a revoke in Settings takes
 * effect on the very next request. Caching would make revocation quietly lag behind the UI that
 * claims it happened.
 */
export async function findGrantCovering(input: {
  readonly sessionId: SessionId
  readonly projectPath: string | null
  readonly key: AgentAuthorizationScopeKey
}) {
  if (input.key.requesterId === PULL_REQUEST_REQUESTER_ID) {
    const match: MatchedAuthorizationGrant | undefined = await (
      await pullRequestGrants()
    ).find(input.key, listSessionGrants(input.sessionId))
    return match
  }

  const sessionMatch = findMatchingGrant(listSessionGrants(input.sessionId), input.key)
  if (sessionMatch) {
    return { source: 'session', grant: sessionMatch } satisfies MatchedAuthorizationGrant
  }

  if (!input.projectPath) return undefined

  try {
    const projectMatch = findMatchingGrant(
      await listProjectAuthorizationGrants(input.projectPath),
      input.key,
    )
    return (projectMatch ? { source: 'project', grant: projectMatch } : undefined) satisfies
      | MatchedAuthorizationGrant
      | undefined
  } catch (cause) {
    // An unreadable project config must not be read as "granted".
    logger.warn('Failed to read project authorization grants; treating as no grant', {
      projectPath: input.projectPath,
      error: cause instanceof Error ? cause.message : String(cause),
    })
    return undefined
  }
}

/**
 * Persists a grant for the project, surviving restarts until revoked. A pull request write's grant
 * is refused: its standing approvals are kept on this machine (`pullRequestGrants`), never
 * in a file the project's teammates pull.
 */
export async function grantForProject(projectPath: string, key: AgentAuthorizationScopeKey) {
  if (key.requesterId === PULL_REQUEST_REQUESTER_ID) {
    throw new Error(
      "A pull request approval is kept on this machine, not in the project's settings.",
    )
  }
  await grantProjectAuthorization(projectPath, key)
}

/**
 * Removes a persisted grant. Applies from the next request, never retroactively. A pull request
 * key is removed from this machine's approvals; when this machine kept none for it, or its
 * approvals cannot be read, from the project file, where a build before ADR 0101's machine
 * approvals kept them.
 */
export async function revokeForProject(projectPath: string, key: AgentAuthorizationScopeKey) {
  if (key.requesterId === PULL_REQUEST_REQUESTER_ID) {
    try {
      if (await revokeForMachine(key)) return
    } catch (cause) {
      logger.warn(
        "Failed to revoke from this machine's authorization grants; trying the project's",
        {
          projectPath,
          error: cause instanceof Error ? cause.message : String(cause),
        },
      )
    }
  }
  await revokeProjectAuthorization(projectPath, key)
}

/** Every persisted grant for a project, for the Settings list. */
export async function listGrantsForProject(projectPath: string) {
  return listProjectAuthorizationGrants(projectPath)
}

/** Removes an approval kept on this machine; true when there was one. */
export async function revokeForMachine(key: AgentAuthorizationScopeKey) {
  return (await pullRequestGrants()).revoke(key)
}

/** Every approval kept on this machine, for the Settings list. */
export async function listGrantsForMachine() {
  return (await pullRequestGrants()).list()
}
