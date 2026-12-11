import { previewsWithinLimit } from '@shared/session-draft-handover-limits'
import type { SessionId } from '@shared/types/brand'
import type {
  ReturnedSessionDrafts,
  SessionDraftHandover,
  SessionPopOutDraftSync,
  SessionPopOutSessionRequest,
  SessionPopOutTakeReturnedDrafts,
} from '@shared/types/session-pop-out'
import { isSendableHandover, joinedWithReturned } from './session-pop-out-draft-join'

/**
 * The previews still named by a draft, newest bytes first, within the bytes one handover may
 * carry (`SESSION_DRAFT_HANDOVER_LIMITS`): syncs that each fit do not add up past them.
 */
function keptPreviews(previous: SessionDraftHandover | undefined, next: SessionDraftHandover) {
  const named = new Set(
    next.drafts.flatMap((draft) => draft.attachments.map((attachment) => attachment.id)),
  )
  const previews = new Map(
    [...(previous?.previews ?? []), ...next.previews].map((preview) => [
      preview.attachmentId,
      preview,
    ]),
  )
  return previewsWithinLimit(
    [...previews.values()].filter((preview) => named.has(preview.attachmentId)),
  )
}

/** A return that waits for the main window; `sessionRemoved` for a Session deleted elsewhere. */
interface WaitingReturn {
  readonly returnId: number
  readonly sessionRemoved: boolean
}

/**
 * A return set apart from its Session's drafts: joined with the drafts the main window gave up as
 * the Session popped out again, they would have gone past a handover's bounds.
 */
interface ApartReturn extends WaitingReturn {
  readonly sessionId: SessionId
  readonly handover: SessionDraftHandover
}

interface DraftStoreState {
  /** The latest drafts of each popped-out or returned Session. */
  readonly latest: Map<SessionId, SessionDraftHandover>
  /** The Sessions whose `latest` drafts were returned. */
  readonly returned: Map<SessionId, WaitingReturn>
  /** Returns set apart, by return. */
  readonly apart: Map<number, ApartReturn>
}

function apartOf(state: DraftStoreState, sessionId: SessionId) {
  return [...state.apart.values()].filter((each) => each.sessionId === sessionId)
}

/** What puts `sessionId`'s drafts back as they are now, for an open that fails. */
function putBackAsNow(state: DraftStoreState, sessionId: SessionId) {
  const before = {
    latest: state.latest.get(sessionId),
    returned: state.returned.get(sessionId),
    apart: apartOf(state, sessionId),
  }
  return () => {
    if (before.latest === undefined) state.latest.delete(sessionId)
    else state.latest.set(sessionId, before.latest)
    if (before.returned === undefined) state.returned.delete(sessionId)
    else state.returned.set(sessionId, before.returned)
    for (const each of apartOf(state, sessionId)) state.apart.delete(each.returnId)
    for (const each of before.apart) state.apart.set(each.returnId, each)
  }
}

/** Every return that waits, oldest first: the main window files them in this order. */
function waitingIn(state: DraftStoreState) {
  const returnedNow = [...state.returned].flatMap(([sessionId, waiting]) => {
    const handover = state.latest.get(sessionId)
    return handover === undefined ? [] : [{ ...waiting, sessionId, handover }]
  })
  return [...state.apart.values(), ...returnedNow]
    .sort((first, second) => first.returnId - second.returnId)
    .map(({ sessionId, returnId, handover, sessionRemoved }) => {
      const each: ReturnedSessionDrafts = {
        sessionId,
        returnId,
        handover,
        ...(sessionRemoved ? { sessionRemoved } : {}),
      }
      return each
    })
}

/**
 * Lets go of the returns the main window `filed`, the same return of each Session only, and
 * answers what still waits. `taken` names, once each Session has nothing left waiting, the newest
 * return it let go and the Follow-up edit hold its drafts name, which the window that filed them
 * last adopts (the composer keeps one edit a Session); its other parked holds then end.
 */
function takeFrom(state: DraftStoreState, filed: SessionPopOutTakeReturnedDrafts['filed']) {
  const newest = new Map<
    SessionId,
    { readonly returnId: number; readonly adoptHoldId: string | undefined }
  >()
  const letGo = (sessionId: SessionId, returnId: number, handover?: SessionDraftHandover) => {
    if (returnId < (newest.get(sessionId)?.returnId ?? 0)) return
    newest.set(sessionId, { returnId, adoptHoldId: handover?.followUpEdit?.holdId })
  }
  for (const { sessionId, returnId } of filed) {
    if (state.returned.get(sessionId)?.returnId === returnId) {
      letGo(sessionId, returnId, state.latest.get(sessionId))
      state.returned.delete(sessionId)
      state.latest.delete(sessionId)
    }
    const apart = state.apart.get(returnId)
    if (apart?.sessionId === sessionId) {
      letGo(sessionId, returnId, apart.handover)
      state.apart.delete(returnId)
    }
  }
  const waiting = waitingIn(state)
  const taken = [...newest]
    .filter(([sessionId]) => !waiting.some((each) => each.sessionId === sessionId))
    .map(([sessionId, each]) => ({ sessionId, ...each }))
  return { waiting, taken }
}

/**
 * The composer drafts of popped-out Sessions, kept by the Session pop-out's controller
 * (`docs/specs/session-pop-out.md`, "Popping out, returning and closing"). Drafts live in each
 * renderer's composer store; this copy is what lets them cross windows.
 *
 * - While a Session is popped out its pop-out owns its drafts, and this holds the latest it sent,
 *   which the pop-out reads back at every start, so a reload keeps them.
 * - Once the pop-out closes they are returned: they wait here for the main window to take them,
 *   which it does at once, or when it next starts. It reads them, files them, then names what it
 *   filed, and only then are they let go: a page that reloads in between reads them again.
 *
 * Image bytes cross once per attachment: a sync names only the previews it has not sent before,
 * and the ones still in a draft are kept from earlier syncs.
 */
export function createSessionPopOutDraftStore() {
  const state: DraftStoreState = { latest: new Map(), returned: new Map(), apart: new Map() }
  const { latest, returned } = state
  let lastReturnId = 0

  /** The latest drafts of a Session that is popped out, or about to be. */
  function keep(sessionId: SessionId, handover: SessionDraftHandover) {
    returned.delete(sessionId)
    // Nothing unsent: nothing waits for the main window either.
    if (handover.drafts.length === 0 && handover.followUpEdit === undefined) {
      latest.delete(sessionId)
      return
    }
    latest.set(sessionId, {
      ...handover,
      previews: keptPreviews(latest.get(sessionId), handover),
    })
  }

  return {
    keep,

    /**
     * The main window pops a Session out with drafts of its own. Drafts that came back from an
     * earlier pop-out and that it has not filed (`filedReturnId` names another return, or none) go
     * with them: they were lost when these replaced them. Joined past a handover's bounds, they
     * wait apart instead, the same return. Answers what puts the store back as it was, for an open
     * that fails, and the parked hold of a returned Follow-up edit that gave way to the main
     * window's own, which no draft names any more.
     */
    keepGivenUp(sessionId: SessionId, handover: SessionDraftHandover, filedReturnId?: number) {
      const putBack = putBackAsNow(state, sessionId)
      const waiting = returned.get(sessionId)
      const back =
        waiting !== undefined && waiting.returnId !== filedReturnId
          ? latest.get(sessionId)
          : undefined
      const joined = back === undefined ? handover : joinedWithReturned(handover, back)
      if (waiting !== undefined && back !== undefined && !isSendableHandover(joined)) {
        state.apart.set(waiting.returnId, { ...waiting, sessionId, handover: back })
        keep(sessionId, handover)
        return { putBack, unnamedHoldId: undefined }
      }
      keep(sessionId, joined)
      const backHoldId = back?.followUpEdit?.holdId
      const unnamedHoldId = backHoldId === joined.followUpEdit?.holdId ? undefined : backHoldId
      return { putBack, unnamedHoldId }
    },

    /**
     * A Session pops out: drafts that came back from an earlier pop-out and that the main window
     * has not taken yet go with it again. Not the return the main window says it filed
     * (`filedReturnId`): it has those drafts, or sent them. Answers what puts them back as they
     * were, the same return, for an open that fails.
     */
    claim(sessionId: SessionId, filedReturnId?: number) {
      const putBack = putBackAsNow(state, sessionId)
      const filed =
        filedReturnId !== undefined && returned.get(sessionId)?.returnId === filedReturnId
      returned.delete(sessionId)
      if (filed) latest.delete(sessionId)
      return { putBack, unnamedHoldId: undefined }
    },

    read(sessionId: SessionId) {
      return latest.get(sessionId) ?? null
    },

    /**
     * The pop-out closed: its Session's drafts wait for the main window, which carries them to New
     * session when `sessionRemoved`, as it does those set apart. True when any of them wait.
     */
    markReturned(sessionId: SessionId, sessionRemoved = false) {
      const apart = apartOf(state, sessionId)
      if (sessionRemoved) {
        for (const each of apart) state.apart.set(each.returnId, { ...each, sessionRemoved })
      }
      if (!latest.has(sessionId)) return apart.length > 0
      lastReturnId += 1
      returned.set(sessionId, { returnId: lastReturnId, sessionRemoved })
      return true
    },

    /** The Session was archived or deleted: its drafts go, and the main window never gets them. */
    forget(sessionId: SessionId) {
      latest.delete(sessionId)
      returned.delete(sessionId)
      for (const each of apartOf(state, sessionId)) state.apart.delete(each.returnId)
    },

    /** Lets go of the returns the main window `filed`, and answers what still waits (`takeFrom`). */
    takeReturned: (filed: SessionPopOutTakeReturnedDrafts['filed']) => takeFrom(state, filed),
  }
}

/** The open pop-out, as its draft channels see it. */
interface DraftingPopOut {
  /** Its page's id, kept from open: the window's own getter throws once it is destroyed. */
  readonly contentsId: number
  readonly sessionId: SessionId
  /** Ends the controller's wait for the drafts it asked for as the pop-out closes. */
  readonly finalDraftsArrived: (() => void) | null
}

/**
 * The draft channels: the pop-out's syncs and reads, and the main window's take. A message from a
 * pop-out that is no longer the open one, as a sync that arrives after a second Session popped
 * out, is dropped.
 */
export function sessionPopOutDraftChannels(
  drafts: ReturnType<typeof createSessionPopOutDraftStore>,
  currentPopOut: () => DraftingPopOut | null,
  dependencies: {
    readonly handOverParkedFollowUpEditHolds: (
      takerId: number,
      sessionId: SessionId,
      adoptHoldId: string | undefined,
      samePage: () => boolean,
    ) => void
    readonly windowPageCheck: (takerId: number) => () => boolean
  },
) {
  /** The page that last read each waiting return: its hold goes only to that page. */
  let readBy = new Map<number, { readonly takerId: number; readonly samePage: () => boolean }>()
  return {
    syncDrafts(senderId: number, sync: SessionPopOutDraftSync) {
      const popOut = currentPopOut()
      // Compared by the id kept at open: the window may be destroyed by now.
      if (popOut === null || popOut.contentsId !== senderId) return
      if (popOut.sessionId !== sync.sessionId) return
      drafts.keep(sync.sessionId, sync.handover)
      if (sync.final) popOut.finalDraftsArrived?.()
    },

    /** The latest drafts of the popped-out Session, which its pop-out reads at every start. */
    readDrafts: (request: SessionPopOutSessionRequest) => drafts.read(request.sessionId),

    /**
     * The main window lets go of the returned drafts it filed, whose parked Follow-up edit holds go
     * to its page (`onTaken`), and reads the ones that still wait.
     */
    takeReturnedDrafts(takerId: number, request: SessionPopOutTakeReturnedDrafts) {
      const { waiting, taken } = drafts.takeReturned(request.filed)
      for (const each of taken) {
        const reader = readBy.get(each.returnId)
        const samePage = reader?.takerId === takerId ? reader.samePage : () => false
        dependencies.handOverParkedFollowUpEditHolds(
          takerId,
          each.sessionId,
          each.adoptHoldId,
          samePage,
        )
      }
      const samePage = waiting.length > 0 ? dependencies.windowPageCheck(takerId) : () => false
      readBy = new Map(waiting.map((each) => [each.returnId, { takerId, samePage }]))
      return waiting
    },
  }
}
