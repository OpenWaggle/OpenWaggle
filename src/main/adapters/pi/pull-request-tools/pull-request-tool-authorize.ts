import type { SourceControlRepositoryIdentity } from '@shared/types/change-request'
import {
  approvalRepositoryName,
  type PullRequestWriteKind,
  pullRequestScopeKey,
} from '@shared/types/pull-request-authorization'
import { getOpenWaggleAuthorize } from '../agent-kernel/openwaggle-authorize-channel'
import type { PullRequestToolCall, ResolvedPullRequest } from './pull-request-tool-context'
import { failed } from './pull-request-tool-result'

/*
 * Every write of the pull request tools follows the Session's access mode (issue #702, story 57;
 * ADR 0023): YOLO passes, otherwise the user is asked through OpenWaggle's authorize channel. The
 * grant is keyed so that allowing one write never allows a different one: a merge, a close and an
 * approval are keyed by request and action; comments share one key per request, and so do edits.
 * A merge and enabling auto-merge are keyed by the head commit too, so an approval covers one head.
 * Which approvals a write offers, and the standing one some offer for a whole repository, are the
 * Host's to decide from the key (`@shared/types/pull-request-authorization`).
 * The person reads the request with its host whenever the host is not github.com, and in its
 * host's words: a GitLab merge request is `group/project!12`, where `#12` would be an issue.
 */

const PREVIEW_CHARACTERS = 600

/** The grant a write to an existing request needs. */
export type PullRequestGrant = Exclude<PullRequestWriteKind, 'create'>

export interface PullRequestWrite {
  readonly grant: PullRequestWriteKind
  /** The host's provider, whose noun and sign the card uses. */
  readonly provider: SourceControlRepositoryIdentity['provider']
  /** The request, or for a create the repository, as `host/owner/name[#number]`. */
  readonly resource: string
  /** One line that completes "Allow the agent to …?". */
  readonly action: string
  /** What will be written, such as a comment's text; shown cut to a preview. */
  readonly content?: string
}

/** A repository as an approval names it: `owner/name`, after its host when not github.com. */
export function approvalRepository(repository: SourceControlRepositoryIdentity) {
  return approvalRepositoryName(repository.host, `${repository.owner}/${repository.repository}`)
}

/** What the card calls a request on a provider's host. */
export function requestNoun(provider: SourceControlRepositoryIdentity['provider']) {
  return provider === 'gitlab' ? 'merge request' : 'pull request'
}

/**
 * A request as an approval names it: `owner/name#n`, or `group/project!n` on GitLab, after its
 * host when not github.com.
 */
export function approvalLabel(request: Pick<ResolvedPullRequest, 'target'>) {
  const { repository, number } = request.target
  const sign = repository.provider === 'gitlab' ? '!' : '#'
  return `${approvalRepository(repository)}${sign}${String(number)}`
}

/** `text` cut to the preview an approval shows. */
function previewed(text: string) {
  return text.length > PREVIEW_CHARACTERS ? `${text.slice(0, PREVIEW_CHARACTERS)}...` : text
}

/** The grant key of one write to one request. */
export function requestWrite(
  request: ResolvedPullRequest,
  grant: PullRequestGrant,
  action: string,
  content?: string,
) {
  const { repository, number } = request.target
  const write: PullRequestWrite = {
    grant,
    provider: repository.provider,
    resource: `${repository.host}/${repository.owner}/${repository.repository}#${String(number)}`,
    action,
    ...(content === undefined ? {} : { content }),
  }
  return write
}

/** The same write keyed by the full head commit it is pinned to. */
export function atHead(write: PullRequestWrite, headCommit: string) {
  const pinned: PullRequestWrite = { ...write, resource: `${write.resource}@${headCommit}` }
  return pinned
}

function message(write: PullRequestWrite) {
  if (write.content === undefined) return `The agent wants to ${write.action}.`
  return `The agent wants to ${write.action}:\n\n${previewed(write.content)}`
}

/** Null when the write may go ahead; otherwise the failure the tool answers. */
export async function authorizePullRequestWrite(
  call: PullRequestToolCall,
  write: PullRequestWrite,
) {
  if (!call.ctx.hasUI) {
    if ((await call.resolveAuthorizationMode?.()) === 'yolo') return null
    return failed(
      'forbidden',
      `Not authorized: this Session uses Ask for Approval and this Run has no one to approve it, so the agent did not ${write.action}. Set the Session to YOLO (Full Access) to let the agent write to pull requests without approval.`,
    )
  }
  const title = `Allow a ${requestNoun(write.provider)} change?`
  const text = message(write)
  const signal = call.signal ? { signal: call.signal } : {}
  const channel = getOpenWaggleAuthorize(call.ctx.ui)
  const approved = channel
    ? await channel({
        title,
        message: text,
        scopeKey: pullRequestScopeKey(write.grant, write.resource, write.provider),
        ...signal,
      })
    : await call.ctx.ui.confirm(title, text, signal)
  if (approved) return null
  return failed(
    'cancelled',
    `Not authorized: the user did not allow it, so the agent did not ${write.action}.`,
  )
}
