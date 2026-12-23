import {
  type AgentAuthorizationScopeKey,
  authorizationScopeKeyId,
  findMatchingGrant,
  type ScopedAuthorizationGrant,
} from '@shared/types/agent-authorization-grants'
import type { SessionId } from '@shared/types/brand'
import {
  PULL_REQUEST_REQUESTER_ID,
  type PullRequestApprovalChoices,
  pullRequestApprovalChoices,
} from '@shared/types/pull-request-authorization'
import { machineAuthorizationGrantStore } from '../adapters/machine-authorization-grant-store'
import {
  grantProjectAuthorization,
  listProjectAuthorizationGrants,
  revokeProjectAuthorization,
} from '../config/project-config'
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

function describeCause(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * A pull request write is covered only by what its choices allow (ADR 0101): a session approval of
 * the same key when a session approval is offered, or a standing approval kept on this machine for
 * its action and repository. A grant in the project file never covers one, since teammates pull
 * that file, and an approval or a request for changes has no standing grant to find, whatever a
 * hand edit put in the machine's file.
 */
async function findPullRequestGrant(
  sessionId: SessionId,
  key: AgentAuthorizationScopeKey,
  choices: PullRequestApprovalChoices,
) {
  const sessionMatch = choices.session
    ? findMatchingGrant(listSessionGrants(sessionId), key)
    : undefined
  if (sessionMatch) {
    return { source: 'session', grant: sessionMatch } satisfies MatchedAuthorizationGrant
  }
  if (choices.standing === null) return undefined
  try {
    const machineMatch = findMatchingGrant(
      await machineAuthorizationGrantStore().list(),
      choices.standing.key,
    )
    return (machineMatch ? { source: 'machine', grant: machineMatch } : undefined) satisfies
      | MatchedAuthorizationGrant
      | undefined
  } catch (cause) {
    // An unreadable file of this machine's approvals must not be read as "granted".
    logger.warn("Failed to read this machine's authorization grants; treating as no grant", {
      error: describeCause(cause),
    })
    return undefined
  }
}

/**
 * Finds a grant that already covers a request, session scope first.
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
  const pullRequest = pullRequestApprovalChoices(input.key)
  if (pullRequest) return findPullRequestGrant(input.sessionId, input.key, pullRequest)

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
      error: describeCause(cause),
    })
    return undefined
  }
}

/**
 * Persists a grant for the project, surviving restarts until revoked. A pull request write's grant
 * is refused: its standing approvals are kept on this machine (`grantForMachine`), never in a file
 * the project's teammates pull.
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
 * key is removed from this machine's approvals; when this machine kept none for it, from the
 * project file, where a build before ADR 0101's machine approvals kept them.
 */
export async function revokeForProject(projectPath: string, key: AgentAuthorizationScopeKey) {
  if (key.requesterId === PULL_REQUEST_REQUESTER_ID) {
    if (await machineAuthorizationGrantStore().revoke(key)) return
  }
  await revokeProjectAuthorization(projectPath, key)
}

/** Every persisted grant for a project, for the Settings list. */
export async function listGrantsForProject(projectPath: string) {
  return listProjectAuthorizationGrants(projectPath)
}

/** Keeps a standing approval on this machine, until revoked in Settings. */
export async function grantForMachine(key: AgentAuthorizationScopeKey) {
  await machineAuthorizationGrantStore().grant(key)
}

/** Every approval kept on this machine, for the Settings list. */
export async function listGrantsForMachine() {
  return machineAuthorizationGrantStore().list()
}
