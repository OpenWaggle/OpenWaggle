import { RETURNED_DRAFTS_PAST_BOUNDS_ERROR_NAME } from '@shared/domain/session-pop-out-refusals'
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

/**
 * A Pop out with drafts of the main window's own while a return of its Session waits that the main
 * window has not filed, and joined they would pass a handover's bounds, which the pop-out's page
 * could neither read nor sync back. The return keeps waiting, for the main window to file as it
 * would have, and the main window keeps its own drafts: a Session has one return waiting at most.
 * The main window tells the user why and files the return (`usePopOutSession`).
 */
export class ReturnedDraftsPastBoundsError extends Error {
  constructor() {
    super(
      'This Session’s drafts from its last pop-out are not filed yet, and joined with these they are too large to move.',
    )
    this.name = RETURNED_DRAFTS_PAST_BOUNDS_ERROR_NAME
  }
}

/** A return that waits for the main window; `sessionRemoved` for a Session deleted elsewhere. */
interface WaitingReturn {
  readonly returnId: number
  readonly sessionRemoved: boolean
}

interface DraftStoreState {
  /** The latest drafts of each popped-out or returned Session. */
  readonly latest: Map<SessionId, SessionDraftHandover>
  /** The Sessions whose `latest` drafts were returned, each with its one waiting return. */
  readonly returned: Map<SessionId, WaitingReturn>
}

/** What puts `sessionId`'s drafts back as they are now, for an open that fails. */
function putBackAsNow(state: DraftStoreState, sessionId: SessionId) {
  const before = { latest: state.latest.get(sessionId), returned: state.returned.get(sessionId) }
  return () => {
    if (before.latest === undefined) state.latest.delete(sessionId)
    else state.latest.set(sessionId, before.latest)
    if (before.returned === undefined) state.returned.delete(sessionId)
    else state.returned.set(sessionId, before.returned)
  }
}

/**
 * The parked hold of the Session's waiting return that the drafts going to its pop-out (`kept`) do
 * not name: a returned Follow-up edit the main window's own replaced, or the edit of a return the
 * main window filed past its text. No composer would adopt it, and its queue would wait for the
 * parked deadline.
 */
function holdNoLongerNamed(
  state: DraftStoreState,
  sessionId: SessionId,
  kept: SessionDraftHandover | undefined,
) {
  if (!state.returned.has(sessionId)) return undefined
  const holdId = state.latest.get(sessionId)?.followUpEdit?.holdId
  return holdId === kept?.followUpEdit?.holdId ? undefined : holdId
}

/**
 * The drafts the main window gives up for `sessionId`, joined with the Session's waiting return
 * unless the main window filed that (`filedReturnId` names it): what its pop-out would be given.
 */
function joinedGivenUp(
  state: DraftStoreState,
  sessionId: SessionId,
  handover: SessionDraftHandover,
  filedReturnId: number | undefined,
) {
  const waiting = state.returned.get(sessionId)
  const unfiled = waiting !== undefined && waiting.returnId !== filedReturnId
  const back = unfiled ? state.latest.get(sessionId) : undefined
  return back === undefined ? handover : joinedWithReturned(handover, back)
}

/** Every return that waits, oldest first: the main window files them in this order. */
function waitingIn(state: DraftStoreState) {
  return [...state.returned]
    .flatMap(([sessionId, { returnId, sessionRemoved }]) => {
      const handover = state.latest.get(sessionId)
      if (handover === undefined) return []
      const each: ReturnedSessionDrafts = {
        sessionId,
        returnId,
        handover,
        ...(sessionRemoved ? { sessionRemoved } : {}),
      }
      return [each]
    })
    .sort((first, second) => first.returnId - second.returnId)
}

/**
 * Lets go of the returns the main window `filed`, the same return of each Session only, and
 * answers what still waits. `taken` names each Session let go and the Follow-up edit hold its
 * drafts name, for the window that took them to adopt; its other parked holds then end.
 */
function takeFrom(state: DraftStoreState, filed: SessionPopOutTakeReturnedDrafts['filed']) {
  const taken: {
    readonly sessionId: SessionId
    readonly returnId: number
    readonly adoptHoldId: string | undefined
  }[] = []
  for (const { sessionId, returnId } of filed) {
    if (state.returned.get(sessionId)?.returnId !== returnId) continue
    taken.push({
      sessionId,
      returnId,
      adoptHoldId: state.latest.get(sessionId)?.followUpEdit?.holdId,
    })
    state.returned.delete(sessionId)
    state.latest.delete(sessionId)
  }
  return { waiting: waitingIn(state), taken }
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
  const state: DraftStoreState = { latest: new Map(), returned: new Map() }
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
     * with them: they were lost when these replaced them. Joined past a handover's bounds, they are
     * refused (`ReturnedDraftsPastBoundsError`) and the store does not change. The controller asks
     * `joinPassesBounds` first, before it closes another Session's pop-out. Answers what puts the
     * store back as it was, for an open that fails, and the parked hold of the waiting return that
     * no draft names any more (`holdNoLongerNamed`).
     */
    keepGivenUp(sessionId: SessionId, handover: SessionDraftHandover, filedReturnId?: number) {
      const joined = joinedGivenUp(state, sessionId, handover, filedReturnId)
      if (!isSendableHandover(joined)) throw new ReturnedDraftsPastBoundsError()
      const putBack = putBackAsNow(state, sessionId)
      const unnamedHoldId = holdNoLongerNamed(state, sessionId, joined)
      keep(sessionId, joined)
      return { putBack, unnamedHoldId }
    },

    /**
     * Whether `keepGivenUp` would refuse these drafts: joined with the Session's waiting return the
     * main window has not filed, they pass a handover's bounds. A Pop out asks before it closes
     * another Session's pop-out, so a refused one changes nothing.
     */
    joinPassesBounds: (
      sessionId: SessionId,
      handover: SessionDraftHandover,
      filedReturnId?: number,
    ) => !isSendableHandover(joinedGivenUp(state, sessionId, handover, filedReturnId)),

    /**
     * A Session pops out: drafts that came back from an earlier pop-out and that the main window
     * has not taken yet go with it again. Not the return the main window says it filed
     * (`filedReturnId`): it has those drafts, or sent them, and its Follow-up edit's parked hold,
     * which nothing adopts, is answered to end. Answers what puts them back as they were, the same
     * return, for an open that fails.
     */
    claim(sessionId: SessionId, filedReturnId?: number) {
      const putBack = putBackAsNow(state, sessionId)
      const filed =
        filedReturnId !== undefined && returned.get(sessionId)?.returnId === filedReturnId
      const unnamedHoldId = filed ? holdNoLongerNamed(state, sessionId, undefined) : undefined
      returned.delete(sessionId)
      if (filed) latest.delete(sessionId)
      return { putBack, unnamedHoldId }
    },

    read(sessionId: SessionId) {
      return latest.get(sessionId) ?? null
    },

    /**
     * The pop-out closed: its Session's drafts wait for the main window, which carries them to New
     * session when `sessionRemoved`. True when they wait.
     */
    markReturned(sessionId: SessionId, sessionRemoved = false) {
      if (!latest.has(sessionId)) return false
      lastReturnId += 1
      returned.set(sessionId, { returnId: lastReturnId, sessionRemoved })
      return true
    },

    /** The Session was archived or deleted: its drafts go, and the main window never gets them. */
    forget(sessionId: SessionId) {
      latest.delete(sessionId)
      returned.delete(sessionId)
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
