import { getOpenWaggleAuthorize } from '../agent-kernel/openwaggle-authorize-channel'
import type { PullRequestToolCall, ResolvedPullRequest } from './pull-request-tool-context'
import { failed } from './pull-request-tool-result'

/*
 * Every write of the pull request tools follows the Session's access mode (issue #702, story 57;
 * ADR 0023): YOLO passes, otherwise the user is asked through OpenWaggle's authorize channel. The
 * grant is keyed so that allowing one write never allows a different one: a merge, a close and an
 * approval are keyed by request and action; comments share one key per request, and so do edits.
 */

export const PULL_REQUEST_REQUESTER_ID = 'openwaggle:pull-requests'
const REQUESTER = 'Pull requests'
const PREVIEW_CHARACTERS = 600

/** The grant a write needs. */
export type PullRequestGrant =
  | 'merge'
  | 'enable-auto-merge'
  | 'disable-auto-merge'
  | 'close'
  | 'reopen'
  | 'approve'
  | 'request-changes'
  | 'comment'
  | 'edit'
  | 'rerun-checks'

export interface PullRequestWrite {
  readonly grant: PullRequestGrant | 'create'
  /** The request, or for a create the repository, as `host/owner/name[#number]`. */
  readonly resource: string
  /** One line that completes "Allow the agent to …?". */
  readonly action: string
  /** What will be written, such as a comment's text; shown cut to a preview. */
  readonly content?: string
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
    resource: `${repository.host}/${repository.owner}/${repository.repository}#${String(number)}`,
    action,
    ...(content === undefined ? {} : { content }),
  }
  return write
}

function message(write: PullRequestWrite) {
  if (write.content === undefined) return `The agent wants to ${write.action}.`
  const shown =
    write.content.length > PREVIEW_CHARACTERS
      ? `${write.content.slice(0, PREVIEW_CHARACTERS)}...`
      : write.content
  return `The agent wants to ${write.action}:\n\n${shown}`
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
  const title = 'Allow a pull request change?'
  const text = message(write)
  const signal = call.signal ? { signal: call.signal } : {}
  const channel = getOpenWaggleAuthorize(call.ctx.ui)
  const approved = channel
    ? await channel({
        title,
        message: text,
        scopeKey: {
          requesterId: PULL_REQUEST_REQUESTER_ID,
          requester: REQUESTER,
          capability: 'actions.execute',
          resource: `${write.grant}:${write.resource}`,
        },
        ...signal,
      })
    : await call.ctx.ui.confirm(title, text, signal)
  if (approved) return null
  return failed(
    'cancelled',
    `Not authorized: the user did not allow it, so the agent did not ${write.action}.`,
  )
}
