import {
  type AgentAuthorizationScopeKey,
  findMatchingGrant,
  isMachineOnlyAuthorizationRequester,
  type ScopedAuthorizationGrant,
} from '@shared/types/agent-authorization-grants'
import type { SessionId } from '@shared/types/brand'
import { listSessionGrants } from './agent-session-authorization-grants'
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
  if (isMachineOnlyAuthorizationRequester(input.key.requesterId)) {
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
  if (isMachineOnlyAuthorizationRequester(key.requesterId)) {
    throw new Error(
      "A pull request or issue approval is kept on this machine, not in the project's settings.",
    )
  }
  await grantProjectAuthorization(projectPath, key)
}

/**
 * Removes a persisted grant. Applies from the next request, never retroactively. A pull request
 * key is removed from this machine's approvals; when this machine kept none for it, or its
 * approvals cannot be read, from the project file, where a build before ADR 0101's machine
 * approvals kept them. When the machine's file could not be changed and the project file held no
 * such grant, the approval may still be in effect, so the revoke fails rather than report success.
 */
export async function revokeForProject(projectPath: string, key: AgentAuthorizationScopeKey) {
  let machineFailure: Error | null = null
  if (isMachineOnlyAuthorizationRequester(key.requesterId)) {
    try {
      if (await revokeForMachine(key)) return
    } catch (cause) {
      machineFailure = cause instanceof Error ? cause : new Error(String(cause))
      logger.warn(
        "Failed to revoke from this machine's authorization grants; trying the project's",
        {
          projectPath,
          error: cause instanceof Error ? cause.message : String(cause),
        },
      )
    }
  }
  const removed = await revokeProjectAuthorization(projectPath, key)
  if (!removed && machineFailure !== null) throw machineFailure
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
