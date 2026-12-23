import {
  type AgentAuthorizationScopeKey,
  findMatchingGrant,
  type ScopedAuthorizationGrant,
} from '@shared/types/agent-authorization-grants'
import { pullRequestApprovalChoices } from '@shared/types/pull-request-authorization'
import { createLogger } from '../../../logger'
import { createMachineAuthorizationGrantStore } from '../../machine-authorization-grant-store'

/*
 * The Host's rules for keeping and finding a pull request write's approval (ADR 0101), loaded with
 * the tools (pull-request-tools-module-file.ts): the Host's authorization path calls them only for
 * a key under the pull request requester, and Settings for this machine's approvals. `directory` is
 * the Session Host's state folder, which holds this machine's file. Nothing is cached: every call
 * reads the file again, so an approval another process kept or revoked counts on the next ask.
 */

const logger = createLogger('agent-authorization-grants')

function describeCause(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * A pull request write is covered only by what its choices allow: a session approval of the same
 * key when a session approval is offered, or a standing approval kept on this machine for its
 * action and repository. A grant in the project file never covers one, since teammates pull that
 * file, and an approval or a request for changes has no standing grant to find, whatever a hand
 * edit put in the machine's file.
 */
async function findPullRequestGrant(
  directory: string,
  key: AgentAuthorizationScopeKey,
  sessionGrants: readonly ScopedAuthorizationGrant[],
) {
  const choices = pullRequestApprovalChoices(key)
  const sessionMatch = choices?.session ? findMatchingGrant(sessionGrants, key) : undefined
  if (sessionMatch) return { source: 'session' as const, grant: sessionMatch }
  if (!choices?.standing) return undefined
  try {
    const machineMatch = findMatchingGrant(
      await createMachineAuthorizationGrantStore(directory).list(),
      choices.standing.key,
    )
    return machineMatch ? { source: 'machine' as const, grant: machineMatch } : undefined
  } catch (cause) {
    // An unreadable file of this machine's approvals must not be read as "granted".
    logger.warn("Failed to read this machine's authorization grants; treating as no grant", {
      error: describeCause(cause),
    })
    return undefined
  }
}

/**
 * Keeps a pull request write's approval only as far as its choices reach. The card offers no other
 * choice, so a wider one comes from elsewhere, such as `openwaggle sessions answer --for`: it allows
 * this write once and keeps nothing. "Always allow" keeps the action for the repository on this
 * machine, never in the project file. `keepForSession` records the write's own key for the session.
 */
async function keepPullRequestApproval(
  directory: string,
  scope: 'session' | 'project',
  sessionId: string,
  key: AgentAuthorizationScopeKey,
  keepForSession: () => void,
) {
  const choices = pullRequestApprovalChoices(key)
  if (scope === 'session') {
    if (choices?.session) {
      keepForSession()
      return
    }
    logger.warn('A pull request write offers no session approval; allowing it once only', {
      sessionId,
    })
    return
  }
  if (!choices?.standing) {
    logger.warn('A pull request write offers no standing approval; allowing it once only', {
      sessionId,
    })
    return
  }
  try {
    await createMachineAuthorizationGrantStore(directory).grant(choices.standing.key)
  } catch (cause) {
    logger.warn('Failed to keep a pull request approval on this machine', {
      error: describeCause(cause),
    })
    // Narrower than asked for, never wider: this request for the session, when that is offered.
    if (choices.session) keepForSession()
  }
}

/** The pull request writes' approvals over this machine's file in `directory`. */
export function pullRequestGrants(directory: string) {
  const store = createMachineAuthorizationGrantStore(directory)
  return {
    /** The kept approval that covers a write, if any; never throws. */
    find: (key: AgentAuthorizationScopeKey, sessionGrants: readonly ScopedAuthorizationGrant[]) =>
      findPullRequestGrant(directory, key, sessionGrants),
    /** Keeps a write's approval as far as its choices reach; never throws. */
    keep: (
      scope: 'session' | 'project',
      sessionId: string,
      key: AgentAuthorizationScopeKey,
      keepForSession: () => void,
    ) => keepPullRequestApproval(directory, scope, sessionId, key, keepForSession),
    /** Every approval kept on this machine. Throws when the file cannot be read. */
    list: store.list,
    /** Keeps `key` as it is, replacing an approval for the same key. */
    grant: store.grant,
    /** Removes the approval kept on this machine for `key`; true when there was one. */
    revoke: store.revoke,
  }
}
