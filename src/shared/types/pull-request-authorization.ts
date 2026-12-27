import {
  type AgentAuthorizationScopeKey,
  PULL_REQUEST_REQUESTER_ID,
} from '@shared/types/agent-authorization-grants'
import type { SourceControlProviderId } from '@shared/types/change-request'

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
 *
 * A GitLab write is asked under the requester "Merge requests", so the card and Settings say
 * "merge request" and `!12` there. The requester is a display name: a key's identity is its
 * requester id, capability and resource, so the words change no key.
 */

export { PULL_REQUEST_REQUESTER_ID }
const PULL_REQUEST_REQUESTER = 'Pull requests'
const MERGE_REQUEST_REQUESTER = 'Merge requests'
/** The capability every pull request write is asked under, kept so stored grants still match. */
const PULL_REQUEST_CAPABILITY = 'actions.execute'

/**
 * What one "Always allow" covers in one repository, and how its choice names it: closing and
 * reopening share one.
 */
const STANDING_ACTIONS = {
  comment: 'comments on {noun}s in',
  edit: '{noun} edits in',
  'close-or-reopen': 'closing and reopening {noun}s in',
  'rerun-checks': 're-running checks in',
  create: 'opening {noun}s in',
}

type PullRequestStandingAction = keyof typeof STANDING_ACTIONS

/**
 * Each write: what it offers beyond "Allow once", a standing action (and this session), `pinned`
 * (this session, at the head commit in its key), `session` (this session only) or `once`
 * (nothing); then how the approval card names it before the repository and number.
 */
const WRITES = {
  comment: ['comment', 'Comment on'],
  edit: ['edit', 'Edit'],
  close: ['close-or-reopen', 'Close'],
  reopen: ['close-or-reopen', 'Reopen'],
  'rerun-checks': ['rerun-checks', 'Re-run checks on'],
  create: ['create', 'Open a {noun} in'],
  merge: ['pinned', 'Merge'],
  'enable-auto-merge': ['pinned', 'Turn on auto-merge for'],
  'disable-auto-merge': ['session', 'Turn off auto-merge for'],
  approve: ['once', 'Approve'],
  'request-changes': ['once', 'Request changes on'],
} satisfies Record<
  string,
  readonly [PullRequestStandingAction | 'pinned' | 'session' | 'once', string]
>

/** One kind of write a pull request tool asks to make. */
export type PullRequestWriteKind = keyof typeof WRITES

/** The host a label leaves out of a repository's name. */
const DEFAULT_HOST = 'github.com'

/** `<write>:<host>/<path>[#n][@head]`, the path holding at least an owner and a name. */
const RESOURCE_PATTERN =
  /^([a-z-]+):([^/#@\s]+)\/([^#@\s]+\/[^#@\s]+)(?:#([1-9]\d*))?(?:@([0-9a-fA-F]+))?$/u

/** The digits of a head commit a label shows, as Git abbreviates one. */
const SHORT_HEAD_LENGTH = 7

function isKeyOf<Table extends object>(
  table: Table,
  key: string,
): key is Extract<keyof Table, string> {
  return Object.hasOwn(table, key)
}

/**
 * One of this file's templates in the words of the host a key's requester names: its noun. Only a
 * template is worded, before the repository, host and head go in, so a `{noun}` in a name stays.
 */
function worded(requester: string, template: string) {
  return template.replaceAll(
    '{noun}',
    requester === MERGE_REQUEST_REQUESTER ? 'merge request' : 'pull request',
  )
}

/** What a grant under the requester lets the agent do, in its host's words. */
export function pullRequestCapabilityLabel(requester: string) {
  return worded(requester, 'Change a {noun}')
}

/** The sign the requester's host numbers its requests by: `!` on GitLab, `#` elsewhere. */
function requestSign(requester: string) {
  return requester === MERGE_REQUEST_REQUESTER ? '!' : '#'
}

function scopeKeyOf(resource: string, requester: string) {
  const key: AgentAuthorizationScopeKey = {
    requester,
    requesterId: PULL_REQUEST_REQUESTER_ID,
    capability: PULL_REQUEST_CAPABILITY,
    resource,
  }
  return key
}

/** The grant key of one pull request write; `target` is `<host>/<owner>/<name>[#n][@head]`. */
export function pullRequestScopeKey(
  write: PullRequestWriteKind,
  target: string,
  provider: SourceControlProviderId,
) {
  return scopeKeyOf(
    `${write}:${target}`,
    provider === 'gitlab' ? MERGE_REQUEST_REQUESTER : PULL_REQUEST_REQUESTER,
  )
}

/** A repository as an approval names it: `owner/name`, after its host when not github.com. */
export function approvalRepositoryName(host: string, path: string) {
  return host.toLowerCase() === DEFAULT_HOST ? path : `${host}/${path}`
}

/** The choices beyond "Allow once" for one pull request write. */
export interface PullRequestApprovalChoices {
  readonly session: boolean
  /** The session approval holds for the head commit in the key, not for later pushes. */
  readonly atHead: boolean
  /** The key "Always allow" keeps, and the sentence that offers it; null when not offered. */
  readonly standing: { readonly key: AgentAuthorizationScopeKey; readonly label: string } | null
}

/** A pull request write's resource, read back; null when it is not one this build writes. */
function parsedWrite(resource: string | undefined) {
  const [, write = '', host = '', path = '', , head] = RESOURCE_PATTERN.exec(resource ?? '') ?? []
  return isKeyOf(WRITES, write) ? { write, host, path, pinned: head !== undefined } : null
}

/**
 * A pull request grant's target in words, or null for another requester's key or one that does
 * not read as a pull request write. An asked write names its target (`Merge OpenWaggle/OpenWaggle
 * #12 at abc1234`); a `kept` key without a request is an "Always allow" (`Comments on pull
 * requests in OpenWaggle/OpenWaggle`).
 */
export function pullRequestResourceLabel(
  key: Pick<AgentAuthorizationScopeKey, 'requester' | 'requesterId' | 'resource'>,
  kept = false,
) {
  if (key.requesterId !== PULL_REQUEST_REQUESTER_ID) return null
  const [, action = '', host = '', path = '', number, head] =
    RESOURCE_PATTERN.exec(key.resource ?? '') ?? []
  const repository = approvalRepositoryName(host, path)
  if (kept && !number && !head && isKeyOf(STANDING_ACTIONS, action)) {
    const covered = worded(key.requester, STANDING_ACTIONS[action])
    return `${covered.charAt(0).toUpperCase()}${covered.slice(1)} ${repository}`
  }
  if (!isKeyOf(WRITES, action)) return null
  const request = number ? ` ${requestSign(key.requester)}${number}` : ''
  return `${worded(key.requester, WRITES[action][1])} ${repository}${request}${head ? ` at ${head.slice(0, SHORT_HEAD_LENGTH)}` : ''}`
}

function standingChoice(
  action: PullRequestStandingAction,
  host: string,
  path: string,
  requester: string,
) {
  const key = scopeKeyOf(`${action}:${host}/${path}`, requester)
  const covered = `${worded(requester, STANDING_ACTIONS[action])} ${approvalRepositoryName(host, path)}`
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
    const onceOnly: PullRequestApprovalChoices = { session: false, atHead: false, standing: null }
    return onceOnly
  }
  const policy: string = WRITES[parsed.write][0]
  const choices: PullRequestApprovalChoices = {
    // A session approval of a pinned write holds for the head in its key, so it needs one.
    session: policy !== 'once' && (policy !== 'pinned' || parsed.pinned),
    atHead: policy === 'pinned' && parsed.pinned,
    standing: isKeyOf(STANDING_ACTIONS, policy)
      ? standingChoice(policy, parsed.host, parsed.path, key.requester)
      : null,
  }
  return choices
}
