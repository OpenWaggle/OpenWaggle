import type { SessionId } from '@shared/types/brand'
import type { SessionPopOutCloseRequest, SessionPopOutState } from '@shared/types/session-pop-out'
import type { PopOutCloseReason } from './session-pop-out-window'

const REASON_WEIGHT: Readonly<Record<PopOutCloseReason, number>> = {
  closed: 0,
  'session-gone': 1,
  discarded: 2,
}

/** The reason that decides where a pop-out's drafts go when two closes meet: the one that drops them wins. */
export function strongerCloseReason(first: PopOutCloseReason, second: PopOutCloseReason) {
  return REASON_WEIGHT[second] > REASON_WEIGHT[first] ? second : first
}

/** How long the user's own removal marks a Session, at most, when the Host never answers. */
export const USER_REMOVAL_MARK_MS = 60_000
/** How long a removal the Host answered still marks: its `deleted` events can come after. */
export const USER_REMOVAL_EVENT_GRACE_MS = 5000

/** Which of the user's removals: an archive names its Session; a delete can take Workers with it. */
export type UserRemovalKind = 'archive' | 'delete'

/**
 * Marks that each end once, and in any case after `USER_REMOVAL_MARK_MS`: two removals of one
 * Session at once each hold their own mark, and a Host call that never answers does not mark the
 * Session for the life of the app.
 */
function boundedMarks<Key>(now: () => number) {
  const expiries = new Map<Key, number[]>()
  const live = (key: Key) => (expiries.get(key) ?? []).filter((expiry) => expiry > now())
  return {
    add: (key: Key) => {
      expiries.set(key, [...live(key), now() + USER_REMOVAL_MARK_MS])
    },
    /** Ends one mark of `key`, at once or after `graceMs`. */
    settle: (key: Key, graceMs = 0) => {
      const [first, ...rest] = live(key)
      const remaining =
        first === undefined || graceMs === 0 ? rest : [...rest, Math.min(first, now() + graceMs)]
      if (remaining.length === 0) expiries.delete(key)
      else expiries.set(key, remaining)
    },
    has: (key: Key) => live(key).length > 0,
  }
}

/**
 * How a popped-out Session's removal closes its pop-out, and which removals are the user's own
 * (decision 20). The user's archive or delete drops its drafts; a deletion by anything else carries
 * their text to New session, as the main window does. Both reach the controller more than once and
 * in no set order: the window's channel answers after the Host's `deleted` event may already have
 * closed the pop-out, and the pop-out's own page may find its Session missing first. The window's
 * channel marks the Session before it asks the Host, so whichever close comes first drops the
 * drafts.
 *
 * A delete the user asked for can remove more than the Session it names: a Queen's takes her
 * Workers, and the Host reports each. While one is under way, every Session the Host deletes counts
 * as the user's. A Session deleted by something else in that moment loses its drafts instead of
 * carrying them; the spec accepts that.
 */
export function sessionRemovalChannels(
  closeSession: (sessionId: SessionId, reason: PopOutCloseReason) => Promise<SessionPopOutState>,
  releaseParkedHolds: (sessionId: SessionId) => void,
  now: () => number = () => Date.now(),
) {
  const removing = boundedMarks<SessionId>(now)
  const deleting = boundedMarks<'delete'>(now)
  /** Why a Session that is gone closes its pop-out. */
  const reasonForGone = (sessionId: SessionId) => {
    const reason: PopOutCloseReason =
      removing.has(sessionId) || deleting.has('delete') ? 'discarded' : 'session-gone'
    return reason
  }
  return {
    /**
     * The pop-out closes, as its close button closes it; nothing navigates. A pop-out whose
     * Session is gone says so with `reason`.
     */
    close: (request: SessionPopOutCloseRequest) =>
      closeSession(
        request.sessionId,
        request.reason === undefined ? 'closed' : reasonForGone(request.sessionId),
      ),

    /** The user asked to archive or delete `sessionId`; the Host has not answered yet. */
    expectUserRemoval: (sessionId: SessionId, kind: UserRemovalKind) => {
      removing.add(sessionId)
      if (kind === 'delete') deleting.add('delete')
    },

    /** The Host refused the user's request, or could not be asked. */
    settleUserRemoval: (sessionId: SessionId, kind: UserRemovalKind) => {
      removing.settle(sessionId)
      if (kind === 'delete') deleting.settle('delete')
    },

    /**
     * The user archived or deleted `sessionId` from a window: its pop-out closes and drops its
     * drafts, attachments included, and nothing goes back to the main window (decision 20). An
     * archive by anything else leaves the pop-out open with its notice. The marks end a moment
     * later, so the Host's `deleted` events that follow its answer still count as the user's.
     */
    discardSession: (sessionId: SessionId, kind: UserRemovalKind) => {
      removing.settle(sessionId, USER_REMOVAL_EVENT_GRACE_MS)
      if (kind === 'delete') deleting.settle('delete', USER_REMOVAL_EVENT_GRACE_MS)
      releaseParkedHolds(sessionId)
      return closeSession(sessionId, 'discarded')
    },

    /**
     * The Host deleted `sessionId`: its pop-out closes. Deleted by the user, its drafts go;
     * deleted elsewhere, their text goes to the main window's New session (decision 20). Its
     * parked Follow-up edit holds end with it.
     */
    sessionDeleted: async (sessionId: SessionId) => {
      const state = await closeSession(sessionId, reasonForGone(sessionId))
      releaseParkedHolds(sessionId)
      return state
    },
  }
}
