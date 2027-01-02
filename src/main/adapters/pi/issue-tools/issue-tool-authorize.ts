import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import { ISSUE_REQUESTER_ID } from '@shared/types/agent-authorization-grants'
import type { IssueTrackerId } from '@shared/types/issue-tracker'
import type {
  LinkIssueResult,
  LinkedIssueTarget,
  UnlinkIssueResult,
} from '@shared/types/linked-issue'
import type { AgentIssueWatches } from '../../../services/source-control/found-issue-listener'
import type { LazyIssueTrackerService } from '../../../services/source-control/issue-tracker-service-runtime'
import { getOpenWaggleAuthorize } from '../agent-kernel/openwaggle-authorize-channel'
import type { PullRequestToolBackend } from '../pull-request-tools/pull-request-tool-context'
import { failed } from '../pull-request-tools/pull-request-tool-result'
import type { IssueToolName } from './issue-tools-parameters'

const PREVIEW_CHARACTERS = 600
const ISSUE_REQUESTER = 'Issues'
const ISSUE_CAPABILITY = 'actions.execute'

export interface IssueToolBackend extends PullRequestToolBackend {
  readonly issueService: () => LazyIssueTrackerService
  /** The Session Host's watches of issues, or null in a process that runs none. */
  readonly issueWatches: () => AgentIssueWatches | null
  readonly linkIssue: (
    sessionId: string,
    target: LinkedIssueTarget,
  ) => Promise<LinkIssueResult | null>
  readonly unlinkIssue: (
    sessionId: string,
    target: LinkedIssueTarget,
  ) => Promise<UnlinkIssueResult | null>
}

export interface IssueToolCall {
  readonly name: IssueToolName
  readonly toolCallId: string
  readonly params: unknown
  readonly ctx: ExtensionContext
  readonly signal?: AbortSignal
  readonly sessionId: string
  readonly workspace: () => Promise<{
    readonly workingPath: string
    readonly projectPath: string
  } | null>
  readonly backend: IssueToolBackend
  readonly resolveAuthorizationMode?: () => Promise<AgentAuthorizationMode>
  readonly scratchDirectory?: string
}

export interface IssueWriteApproval {
  readonly grant: 'create' | 'comment' | 'edit' | 'labels' | 'assignees' | 'close' | 'reopen'
  readonly tracker: IssueTrackerId
  readonly resource: string
  readonly action: string
  readonly content?: string
}

function previewed(text: string) {
  return text.length > PREVIEW_CHARACTERS ? `${text.slice(0, PREVIEW_CHARACTERS)}...` : text
}

/**
 * Authorizes an agent write against an issue using the Session's access mode: YOLO passes,
 * Ask for Approval asks the user through the OpenWaggle authorize channel, and headless Ask for
 * Approval refuses fail-closed.
 */
export async function authorizeIssueWrite(call: IssueToolCall, write: IssueWriteApproval) {
  if (!call.ctx.hasUI) {
    if ((await call.resolveAuthorizationMode?.()) === 'yolo') return null
    return failed(
      'forbidden',
      `Not authorized: this Session uses Ask for Approval and this Run has no one to approve it, so the agent did not ${write.action}. Set the Session to YOLO (Full Access) to let the agent write to issues without approval.`,
    )
  }
  const title = 'Allow an issue change?'
  const text =
    write.content === undefined
      ? `The agent wants to ${write.action}.`
      : `The agent wants to ${write.action}:\n\n${previewed(write.content)}`
  const signal = call.signal ? { signal: call.signal } : {}
  const channel = getOpenWaggleAuthorize(call.ctx.ui)
  const approved = channel
    ? await channel({
        title,
        message: text,
        scopeKey: {
          requester: ISSUE_REQUESTER,
          requesterId: ISSUE_REQUESTER_ID,
          capability: ISSUE_CAPABILITY,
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
