import { previewsWithinLimit } from '@shared/session-draft-handover-limits'
import type { SessionId } from '@shared/types/brand'
import type {
  ReturnedSessionDrafts,
  SessionDraft,
  SessionDraftHandover,
  SessionPopOutDraftSync,
  SessionPopOutSessionRequest,
  SessionPopOutTakeReturnedDrafts,
} from '@shared/types/session-pop-out'

/** Where in its Session a draft was written, and the project it was filed under. */
function placeOf(draft: SessionDraft) {
  return JSON.stringify([draft.position, draft.projectPath])
}

function joinedText(first: string, second: string) {
  if (!first || !second) return first || second
  return `${first}\n\n${second}`
}

/**
 * The drafts the main window gives up, joined with drafts that came back from an earlier pop-out
 * that it has not filed, the way it would have filed them (`receiveSessionDrafts`, `joinDrafts`):
 * at one place its own text first, then the returned. Its Follow-up edit and draft branch, if it
 * has them, are the ones kept.
 */
function joinedWithReturned(given: SessionDraftHandover, back: SessionDraftHandover) {
  const backByPlace = new Map(back.drafts.map((draft) => [placeOf(draft), draft]))
  const drafts = given.drafts.map((held) => {
    const returned = backByPlace.get(placeOf(held))
    if (returned === undefined) return held
    backByPlace.delete(placeOf(held))
    const attachments = [...held.attachments, ...returned.attachments]
    const joined: SessionDraft = {
      ...held,
      input: joinedText(held.input, returned.input),
      attachments: [...new Map(attachments.map((each) => [each.id, each])).values()],
      wagglePreset: returned.wagglePreset ?? held.wagglePreset,
    }
    return joined
  })
  const followUpEdit = given.followUpEdit ?? back.followUpEdit
  const draftBranchSourceNodeId = given.draftBranchSourceNodeId ?? back.draftBranchSourceNodeId
  const handover: SessionDraftHandover = {
    drafts: [...drafts, ...backByPlace.values()],
    editedPending: given.editedPending || back.editedPending,
    ...(followUpEdit === undefined ? {} : { followUpEdit }),
    previews: given.previews,
    ...(draftBranchSourceNodeId === undefined ? {} : { draftBranchSourceNodeId }),
  }
  return handover
}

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
  const latest = new Map<SessionId, SessionDraftHandover>()
  /**
   * Returned Sessions: which return, and `sessionRemoved` for one deleted elsewhere, whose text
   * goes to New session.
   */
  const returned = new Map<
    SessionId,
    { readonly returnId: number; readonly sessionRemoved: boolean }
  >()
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

  /** What puts `sessionId`'s drafts back as they are now, for an open that fails. */
  function putBackAsNow(sessionId: SessionId) {
    const before = { latest: latest.get(sessionId), returned: returned.get(sessionId) }
    return () => {
      if (before.latest === undefined) latest.delete(sessionId)
      else latest.set(sessionId, before.latest)
      if (before.returned === undefined) returned.delete(sessionId)
      else returned.set(sessionId, before.returned)
    }
  }

  return {
    keep,

    /**
     * The main window pops a Session out with drafts of its own. Drafts that came back from an
     * earlier pop-out and that it has not filed (`filedReturnId` names another return, or none) go
     * with them: they were lost when these replaced them. Answers what puts the store back as it
     * was, for an open that fails, and the parked hold of a returned Follow-up edit that gave way
     * to the main window's own, which no draft names any more.
     */
    keepGivenUp(sessionId: SessionId, handover: SessionDraftHandover, filedReturnId?: number) {
      const putBack = putBackAsNow(sessionId)
      const waiting = returned.get(sessionId)
      const back =
        waiting !== undefined && waiting.returnId !== filedReturnId
          ? latest.get(sessionId)
          : undefined
      const joined = back === undefined ? handover : joinedWithReturned(handover, back)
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
      const putBack = putBackAsNow(sessionId)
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
     * session when `sessionRemoved`.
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

    /**
     * Lets go of the returns the main window `filed`, the same return of each Session only, and
     * answers what still waits. `taken` names each Session let go and the Follow-up edit hold its
     * drafts name, for the window that took them to adopt.
     */
    takeReturned(filed: SessionPopOutTakeReturnedDrafts['filed']) {
      const taken: {
        readonly sessionId: SessionId
        readonly returnId: number
        readonly adoptHoldId: string | undefined
      }[] = []
      for (const each of filed) {
        if (returned.get(each.sessionId)?.returnId !== each.returnId) continue
        taken.push({
          sessionId: each.sessionId,
          returnId: each.returnId,
          adoptHoldId: latest.get(each.sessionId)?.followUpEdit?.holdId,
        })
        returned.delete(each.sessionId)
        latest.delete(each.sessionId)
      }
      const waiting = [...returned].flatMap(([sessionId, { returnId, sessionRemoved }]) => {
        const handover = latest.get(sessionId)
        if (handover === undefined) return []
        const each: ReturnedSessionDrafts = {
          sessionId,
          returnId,
          handover,
          ...(sessionRemoved ? { sessionRemoved } : {}),
        }
        return [each]
      })
      return { waiting, taken }
    },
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
