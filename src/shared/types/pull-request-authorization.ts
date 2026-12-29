import {
  type AgentAuthorizationScopeKey,
  isMachineOnlyAuthorizationRequester,
  ISSUE_REQUESTER_ID,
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
const ISSUE_REQUESTER = 'Issues'
/** The capability every pull request or issue write is asked under, kept so stored grants match. */
const PULL_REQUEST_CAPABILITY = 'actions.execute'

/**
 * What one "Always allow" covers in one repository, and how its choice names it: closing and
 * reopening share one.
 */
const STANDING_ACTIONS = {
  comment: 'comments on {noun}s in',
  edit: '{noun} edits in',
  labels: '{noun} label changes in',
  assignees: '{noun} assignee changes in',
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
  labels: ['labels', 'Change labels on'],
  assignees: ['assignees', 'Change assignees on'],
  close: ['close-or-reopen', 'Close'],
  reopen: ['close-or-reopen', 'Reopen'],
  'rerun-checks': ['rerun-checks', 'Re-run checks on'],
  create: ['create', 'Open {aNoun} in'],
  merge: ['pinned', 'Merge'],
  'enable-auto-merge': ['pinned', 'Turn on auto-merge for'],
  'disable-auto-merge': ['session', 'Turn off auto-merge for'],
  approve: ['once', 'Approve'],
  'request-changes': ['once', 'Request changes on'],
} satisfies Record<
  string,
  readonly [PullRequestStandingAction | 'pinned' | 'session' | 'once', string]
>

const ISSUE_ONLY_WRITES: ReadonlySet<string> = new Set(['labels', 'assignees'])
const ISSUE_ALLOWED_WRITES: ReadonlySet<string> = new Set([
  'create',
  'comment',
  'edit',
  'labels',
  'assignees',
  'close',
  'reopen',
])

/** One kind of write a pull request tool asks to make. */
export type PullRequestWriteKind = Exclude<keyof typeof WRITES, 'labels' | 'assignees'>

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
  const noun =
    requester === ISSUE_REQUESTER
      ? 'issue'
      : requester === MERGE_REQUEST_REQUESTER
        ? 'merge request'
        : 'pull request'
  const aNoun = noun === 'issue' ? 'an issue' : `a ${noun}`
  return template.replaceAll('{aNoun}', aNoun).replaceAll('{noun}', noun)
}

/** What a grant under the requester lets the agent do, in its host's words. */
export function pullRequestCapabilityLabel(requester: string) {
  return worded(requester, 'Change {aNoun}')
}

/** The sign the requester's host numbers its requests by: `!` on GitLab, `#` elsewhere. */
function requestSign(requester: string) {
  return requester === MERGE_REQUEST_REQUESTER ? '!' : '#'
}

function scopeKeyOf(resource: string, requester: string, requesterId = PULL_REQUEST_REQUESTER_ID) {
  const key: AgentAuthorizationScopeKey = {
    requester,
    requesterId,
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

function writeAllowedFor(requesterId: string, write: string) {
  if (requesterId === ISSUE_REQUESTER_ID) return ISSUE_ALLOWED_WRITES.has(write)
  return !ISSUE_ONLY_WRITES.has(write)
}

/** A pull request or issue write's resource, read back; null when not allowed for this requester. */
function parsedWrite(requesterId: string, resource: string | undefined) {
  const [, write = '', host = '', path = '', , head] = RESOURCE_PATTERN.exec(resource ?? '') ?? []
  return isKeyOf(WRITES, write) && writeAllowedFor(requesterId, write)
    ? { write, host, path, pinned: head !== undefined }
    : null
}

function displayRequesterOf(requesterId: string, requester: string) {
  return requesterId === ISSUE_REQUESTER_ID ? ISSUE_REQUESTER : requester
}

function standingLabelFor(
  kept: boolean,
  number: string | undefined,
  head: string | undefined,
  requester: string,
  action: string,
  repository: string,
) {
  if (!kept || number || head || !isKeyOf(STANDING_ACTIONS, action)) return null
  const covered = worded(requester, STANDING_ACTIONS[action])
  return `${covered.charAt(0).toUpperCase()}${covered.slice(1)} ${repository}`
}

/**
 * A pull request or issue grant's target in words, or null for another requester's key.
 * An asked write names its target (`Merge OpenWaggle/OpenWaggle #12 at abc1234`,
 * `Edit acme/widgets #42`); a `kept` key without a number is an "Always allow"
 * (`Comments on pull requests in OpenWaggle/OpenWaggle`, `Issue edits in acme/widgets`).
 */
export function pullRequestResourceLabel(
  key: Pick<AgentAuthorizationScopeKey, 'requester' | 'requesterId' | 'resource'>,
  kept = false,
) {
  if (!isMachineOnlyAuthorizationRequester(key.requesterId)) return null
  const [, action = '', host = '', path = '', number, head] =
    RESOURCE_PATTERN.exec(key.resource ?? '') ?? []
  const repository = approvalRepositoryName(host, path)
  const requester = displayRequesterOf(key.requesterId, key.requester)
  const standing = standingLabelFor(kept, number, head, requester, action, repository)
  if (standing !== null) return standing
  if (!isKeyOf(WRITES, action) || !writeAllowedFor(key.requesterId, action)) return null
  const request = number ? ` ${requestSign(requester)}${number}` : ''
  return `${worded(requester, WRITES[action][1])} ${repository}${request}${head ? ` at ${head.slice(0, SHORT_HEAD_LENGTH)}` : ''}`
}

function standingChoice(
  action: PullRequestStandingAction,
  host: string,
  path: string,
  requester: string,
  requesterId: string,
) {
  const displayRequester = displayRequesterOf(requesterId, requester)
  const key = scopeKeyOf(`${action}:${host}/${path}`, displayRequester, requesterId)
  const covered = `${worded(displayRequester, STANDING_ACTIONS[action])} ${approvalRepositoryName(host, path)}`
  return { key, label: `Always allow ${covered} on this machine` }
}

/**
 * The choices for a key, or null when the key is neither a pull request nor an issue write.
 * Standing approvals are kept on this machine only (ADR 0101), never in the project file.
 */
export function pullRequestApprovalChoices(key: AgentAuthorizationScopeKey) {
  if (!isMachineOnlyAuthorizationRequester(key.requesterId)) return null
  const parsed = parsedWrite(key.requesterId, key.resource)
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
      ? standingChoice(policy, parsed.host, parsed.path, key.requester, key.requesterId)
      : null,
  }
  return choices
}
