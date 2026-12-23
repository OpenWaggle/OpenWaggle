import {
  type AgentAuthorizationScopeKey,
  PULL_REQUEST_REQUESTER_ID,
} from '@shared/types/agent-authorization-grants'

/*
 * What a person can approve for the agent's pull request writes (ADR 0101, issue #702 PR 3). The
 * tools ask under one requester and capability, with the write and its target in the resource:
 * `<write>:<host>/<owner>/<name>[#<number>][@<head commit>]`. The Host and the approval card both
 * read the choices from here, so the card never offers a choice the Host would refuse.
 *
 * "Allow once" is always offered. "Allow for this session" covers the same key: one write to one
 * request, and for a merge or enabling auto-merge one head commit. "Always allow" covers one
 * action in one repository, is kept on this machine only (never in the project's settings file,
 * which teammates pull), and is offered only for the writes that can be undone or are cheap.
 */

export { PULL_REQUEST_REQUESTER_ID }
const PULL_REQUEST_REQUESTER = 'Pull requests'
/** The capability every pull request write is asked under, kept so stored grants still match. */
const PULL_REQUEST_CAPABILITY = 'actions.execute'

/**
 * What one "Always allow" covers in one repository, and how its choice names it: closing and
 * reopening share one.
 */
const STANDING_ACTIONS = {
  comment: 'comments on',
  edit: 'pull request edits in',
  'close-or-reopen': 'closing and reopening pull requests in',
  'rerun-checks': 're-running checks in',
  create: 'opening pull requests in',
}

type PullRequestStandingAction = keyof typeof STANDING_ACTIONS

/**
 * What each write offers beyond "Allow once": a standing action (and this session), `pinned`
 * (this session, at the head commit in its key), `session` (this session only) or `once` (nothing).
 */
const WRITE_POLICIES = {
  comment: 'comment',
  edit: 'edit',
  close: 'close-or-reopen',
  reopen: 'close-or-reopen',
  'rerun-checks': 'rerun-checks',
  create: 'create',
  merge: 'pinned',
  'enable-auto-merge': 'pinned',
  'disable-auto-merge': 'session',
  approve: 'once',
  'request-changes': 'once',
} satisfies Record<string, PullRequestStandingAction | 'pinned' | 'session' | 'once'>

/** One kind of write a pull request tool asks to make. */
export type PullRequestWriteKind = keyof typeof WRITE_POLICIES

/** The host a label leaves out of a repository's name. */
const DEFAULT_HOST = 'github.com'

/** `<write>:<host>/<path>[#n][@head]`, the path holding at least an owner and a name. */
const RESOURCE_PATTERN =
  /^([a-z-]+):([^/#@\s]+)\/([^#@\s]+\/[^#@\s]+)(?:#[1-9]\d*)?(@[0-9a-fA-F]+)?$/u

function isKeyOf<Table extends object>(
  table: Table,
  key: string,
): key is Extract<keyof Table, string> {
  return Object.hasOwn(table, key)
}

function scopeKeyOf(resource: string) {
  const key: AgentAuthorizationScopeKey = {
    requester: PULL_REQUEST_REQUESTER,
    requesterId: PULL_REQUEST_REQUESTER_ID,
    capability: PULL_REQUEST_CAPABILITY,
    resource,
  }
  return key
}

/** The grant key of one pull request write; `target` is `<host>/<owner>/<name>[#n][@head]`. */
export function pullRequestScopeKey(write: PullRequestWriteKind, target: string) {
  return scopeKeyOf(`${write}:${target}`)
}

/** A repository as an approval names it: `owner/name`, after its host when not github.com. */
export function approvalRepositoryName(host: string, path: string) {
  return host.toLowerCase() === DEFAULT_HOST ? path : `${host}/${path}`
}

/** The choices beyond "Allow once" for one pull request write. */
export interface PullRequestApprovalChoices {
  readonly session: boolean
  /** The key "Always allow" keeps, and the sentence that offers it; null when not offered. */
  readonly standing: { readonly key: AgentAuthorizationScopeKey; readonly label: string } | null
}

/** A pull request write's resource, read back; null when it is not one this build writes. */
function parsedWrite(resource: string | undefined) {
  const [, write = '', host = '', path = '', head] = RESOURCE_PATTERN.exec(resource ?? '') ?? []
  return isKeyOf(WRITE_POLICIES, write) ? { write, host, path, pinned: head !== undefined } : null
}

function standingChoice(action: PullRequestStandingAction, host: string, path: string) {
  const key = scopeKeyOf(`${action}:${host}/${path}`)
  const covered = `${STANDING_ACTIONS[action]} ${approvalRepositoryName(host, path)}`
  return { key, label: `Always allow ${covered} on this machine` }
}

/**
 * The choices for a key, or null when the key is not a pull request write. A key under the pull
 * request requester that does not read as one of its writes is offered "Allow once" only.
 */
export function pullRequestApprovalChoices(key: AgentAuthorizationScopeKey) {
  if (key.requesterId !== PULL_REQUEST_REQUESTER_ID) return null
  const parsed = parsedWrite(key.resource)
  if (key.capability !== PULL_REQUEST_CAPABILITY || parsed === null) {
    const onceOnly: PullRequestApprovalChoices = { session: false, standing: null }
    return onceOnly
  }
  const policy: string = WRITE_POLICIES[parsed.write]
  const choices: PullRequestApprovalChoices = {
    // A session approval of a pinned write holds for the head in its key, so it needs one.
    session: policy !== 'once' && (policy !== 'pinned' || parsed.pinned),
    standing: isKeyOf(STANDING_ACTIONS, policy)
      ? standingChoice(policy, parsed.host, parsed.path)
      : null,
  }
  return choices
}
