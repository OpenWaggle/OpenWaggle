import type { SessionId } from './brand'
import type {
  LinkChangeRequestResult,
  LinkedChangeRequest,
  LinkedChangeRequestSummaries,
  LinkedChangeRequestTarget,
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
}
