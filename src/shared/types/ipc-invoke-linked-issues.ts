import type { SessionId } from './brand'
import type { ChangeRequestWindowReadOptions } from './change-request-page'
import type {
  IssueCreateRequest,
  IssueCreateResult,
  IssueLinkedSessions,
  IssueListQuery,
  IssuePageList,
  IssueRepositoryReadTarget,
  IssueSectionRead,
  IssueSectionRequest,
  IssueWrite,
  IssueWriteResult,
} from './issue-page'
import type { IssueOutcome, IssueTemplatesResult } from './issue-tracker'
import type { WorkOnIssueResult } from './issue-work-on'
import type {
  LinkedIssue,
  LinkedIssueSummaries,
  LinkedIssueTarget,
  LinkIssueResult,
  UnlinkIssueResult,
} from './linked-issue'

/**
 * Linked issues and Issues page channels, served by the Session Host (revision 42).
 * The Host publishes `session-issues-changed` when a Session's linked issues change and
 * `issues-changed` when an issue is created, written, or read with changes.
 */
export interface IpcLinkedIssuesInvokeChannelMap {
  'linked-issues:list': { args: [sessionId: SessionId]; return: LinkedIssue[] }
  'linked-issues:summaries': {
    args: [sessionIds?: readonly SessionId[]]
    return: LinkedIssueSummaries
  }
  'linked-issues:link': {
    args: [sessionId: SessionId, target: LinkedIssueTarget]
    return: LinkIssueResult
  }
  'linked-issues:unlink': {
    args: [sessionId: SessionId, target: LinkedIssueTarget]
    return: UnlinkIssueResult
  }
  'issue:read': {
    args: [
      target: LinkedIssueTarget,
      section: IssueSectionRequest,
      options?: ChangeRequestWindowReadOptions,
    ]
    return: IssueSectionRead
  }
  'issues:list': {
    args: [query: IssueListQuery, options?: ChangeRequestWindowReadOptions]
    return: IssuePageList
  }
  'issues:write': {
    args: [target: LinkedIssueTarget, write: IssueWrite]
    return: IssueWriteResult
  }
  'issues:create': {
    args: [request: IssueCreateRequest]
    return: IssueCreateResult
  }
  'issues:templates': {
    args: [target: IssueRepositoryReadTarget, options?: ChangeRequestWindowReadOptions]
    return: IssueOutcome<IssueTemplatesResult>
  }
  'issues:linked-sessions': {
    args: [keys: readonly string[]]
    return: IssueLinkedSessions
  }
  /** "Work on this": a new Session in the issue's project, with the issue linked (revision 48). */
  'issues:work-on': {
    args: [target: LinkedIssueTarget]
    return: WorkOnIssueResult
  }
}
