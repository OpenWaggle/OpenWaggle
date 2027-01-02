import type { SessionId } from './brand'
import type {
  ChangeRequestListQuery,
  ChangeRequestWindowReadOptions,
  ChangeRequestPageList,
  ChangeRequestReviewFigure,
  ChangeRequestSectionRequest,
} from './change-request-page'
import type { ChangeRequestLinkedSessions } from './change-request-linked-sessions'
import type {
  ChangeRequestReviewDraftOperation,
  ChangeRequestReviewDraftResult,
} from './change-request-review-draft'
import type { ChangeRequestWatchUntil } from './change-request-watch'
import type { WorkOnChangeRequestResult } from './change-request-work-on'
import type { StartIssueWatchResult, StopIssueWatchResult } from './linked-issue'
import type {
  ChangeRequestWrite,
  ChangeRequestWriteCandidate,
  ChangeRequestWriteResult,
} from './change-request-write'
import type { RepositoryCloneOperation, RepositoryCloneOperationResult } from './repository-clone'
import type {
  ChangeRequestSectionRead,
  LinkChangeRequestResult,
  LinkedChangeRequest,
  LinkedChangeRequestSummaries,
  LinkedChangeRequestTarget,
  StartChangeRequestWatchResult,
  StopChangeRequestWatchResult,
  UnlinkChangeRequestResult,
} from './linked-change-request'

/**
 * Linked change requests (glossary: Linked change request), served by the Session Host. The Host
 * publishes `session-change-requests-changed` when a Session's links or a link's snapshot change.
 */
export interface IpcLinkedChangeRequestInvokeChannelMap {
  /** Every link of one Session that the person has not dismissed, oldest first. */
  'linked-change-requests:list': { args: [sessionId: SessionId]; return: LinkedChangeRequest[] }
  /**
   * The links of the named Sessions, or, when none are named, of the most recently updated
   * Sessions up to `LINKED_CHANGE_REQUEST_SUMMARY_MAX_SESSIONS` (`truncated` when others have
   * links), compact enough for a glyph per sidebar row, in one Host read. A Session with no links
   * is left out.
   */
  'linked-change-requests:summaries': {
    args: [sessionIds?: readonly SessionId[]]
    return: LinkedChangeRequestSummaries
  }
  /** The person links a request, by its pasted URL or an identity the window holds. */
  'linked-change-requests:link': {
    args: [sessionId: SessionId, target: LinkedChangeRequestTarget]
    return: LinkChangeRequestResult
  }
  /** The person unlinks a request; a lookup of the Session's branch does not link it again. */
  'linked-change-requests:unlink': {
    args: [sessionId: SessionId, target: LinkedChangeRequestTarget]
    return: UnlinkChangeRequestResult
  }
  /**
   * The person starts a Change request watch, until the request's checks finish or until it merges
   * or closes; a request the Session has not linked is linked first. Starting it again changes the
   * end condition. An issue's address starts a watch of the issue, the same watch extended to
   * issues, which has no end condition (`until` is ignored) and answers `StartIssueWatchResult`.
   */
  'change-request-watch:start': {
    args: [sessionId: SessionId, target: LinkedChangeRequestTarget, until: ChangeRequestWatchUntil]
    return: StartChangeRequestWatchResult | StartIssueWatchResult
  }
  /** The person stops a Change request watch, or an issue's; the link stays. */
  'change-request-watch:stop': {
    args: [sessionId: SessionId, target: LinkedChangeRequestTarget]
    return: StopChangeRequestWatchResult | StopIssueWatchResult
  }
  /**
   * One section of one request, read by its URL through the Host's change-request service: its
   * checks on the head, its conversation, review threads and timeline, or a section of the Pull
   * requests page (`ChangeRequestPageSections`), named alone or with its parameter. The answer
   * names the section; a failure says why, such as `unsupported` for a host whose provider is not
   * decided or that cannot do it, `not-authenticated` or `rate-limited`.
   */
  'change-request:read': {
    args: [
      target: LinkedChangeRequestTarget,
      section: ChangeRequestSectionRequest,
      options?: ChangeRequestWindowReadOptions,
    ]
    return: ChangeRequestSectionRead
  }
  /**
   * The Pull requests page's list (issue #702, stories 35 to 37): requests across every connected
   * host for a view, a state and filters, per host, so one host's failure leaves the others. No
   * Session and no project path: the window acts as the person (ADR 0108).
   */
  'change-requests:list': {
    args: [query: ChangeRequestListQuery, options?: ChangeRequestWindowReadOptions]
    return: ChangeRequestPageList
  }
  /** The Sidebar's figure: open requests waiting on the person's review, across hosts (story 34). */
  'change-requests:figure': {
    args: [options?: ChangeRequestWindowReadOptions]
    return: ChangeRequestReviewFigure
  }
  /**
   * The person writes to a request from the Pull requests page (ADR 0108). The desktop app asks
   * the Host for the write's candidate, confirms a merge, a close, a branch deletion or an approval
   * of workflow runs with a native dialog, then has the Host apply it. A merge, an approval and a
   * review stay pinned to the head the person saw and answer `head-moved` when it moved.
   */
  'change-requests:write': {
    args: [target: LinkedChangeRequestTarget, write: ChangeRequestWrite]
    return: ChangeRequestWriteResult
  }
  /** Host side of `change-requests:write`: checks the write against a fresh read. Writes nothing. */
  'change-requests:write-candidate': {
    args: [target: LinkedChangeRequestTarget, write: ChangeRequestWrite]
    return: ChangeRequestWriteCandidate
  }
  /** Host side of `change-requests:write`, after the person confirmed: checks again, then writes. */
  'change-requests:write-confirmed': {
    args: [target: LinkedChangeRequestTarget, write: ChangeRequestWrite]
    return: ChangeRequestWriteResult
  }
  /** Reads or changes the review draft the Host keeps for a request until it is submitted. */
  'change-requests:review-draft': {
    args: [target: LinkedChangeRequestTarget, operation: ChangeRequestReviewDraftOperation]
    return: ChangeRequestReviewDraftResult
  }
  /** "Work on this": a new Session whose managed worktree is on the request's branch. */
  'change-requests:work-on': {
    args: [target: LinkedChangeRequestTarget]
    return: WorkOnChangeRequestResult
  }
  /** The Sessions that link each of up to `MAX_LINKED_SESSION_KEYS` request keys. */
  'change-requests:linked-sessions': {
    args: [keys: readonly string[]]
    return: ChangeRequestLinkedSessions
  }
  /** Inspects, clones, cancels, or clones-and-works-on a repository from OpenWaggle (#702). */
  'change-requests:repository-clone': {
    args: [operation: RepositoryCloneOperation]
    return: RepositoryCloneOperationResult
  }
}
