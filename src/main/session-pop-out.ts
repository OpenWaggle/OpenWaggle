import type { SessionId } from '@shared/types/brand'
import type {
  MainWindowNavigationRequest,
  SessionPopOutOpenRequest,
  SessionPopOutReturnRequest,
  SessionPopOutState,
  SessionPopOutSessionRequest,
} from '@shared/types/session-pop-out'
import { appLifecycle } from './desktop-shell/app-lifecycle'
import { focusWindow } from './desktop-ui'
import { createLogger } from './logger'
import {
  createSessionPopOutDraftStore,
  ReturnedDraftsPastBoundsError,
  sessionPopOutDraftChannels,
} from './session-pop-out-drafts'
import { createMainWindowRequests } from './session-pop-out-main-window-requests'
import { sessionRemovalChannels, strongerCloseReason } from './session-pop-out-removal'
import {
  type CloseContext,
  closePopOutWith,
  focusIfShowing,
  openWithDrafts,
  type PopOut,
  type PopOutCloseReason,
  settleClosedDrafts,
  type SessionPopOutDependencies,
  watchPopOut,
} from './session-pop-out-window'
import { broadcastToWindows } from './utils/broadcast'

const logger = createLogger('session-pop-out')

/** How long an update's install may take from closing the windows to quitting the app. */
export const UPDATE_QUIT_GRACE_MS = 30_000

/** An `open` with drafts for the Session whose pop-out is open: the renderer keeps its own copy. */
export class SessionAlreadyPoppedOutError extends Error {
  constructor() {
    super('This Session is already popped out; its drafts stay where they were.')
    this.name = 'SessionAlreadyPoppedOutError'
  }
}

/**
 * Whether the app is quitting: `before-quit`, or an update's install, which closes every window
 * before `before-quit` comes. A quit whose shutdown failed keeps the app open, and is over.
 */
function watchQuit() {
  let quitting = false
  let updateQuitGrace: ReturnType<typeof setTimeout> | null = null
  const stopGrace = () => {
    if (updateQuitGrace !== null) clearTimeout(updateQuitGrace)
    updateQuitGrace = null
  }
  appLifecycle.onBeforeQuit(() => {
    stopGrace()
    quitting = true
  })
  // An update's installer closes the windows, then quits, which `before-quit` announces. An install
  // that fails after its windows closed leaves the app running (`failUpdateInstall`), and the quit
  // is over once no `before-quit` came in time.
  appLifecycle.onBeforeQuitForUpdate(() => {
    stopGrace()
    quitting = true
    updateQuitGrace = setTimeout(() => {
      updateQuitGrace = null
      quitting = false
    }, UPDATE_QUIT_GRACE_MS)
    updateQuitGrace.unref?.()
  })
  return {
    quitting: () => quitting,
    cancelled: () => {
      stopGrace()
      quitting = false
    },
  }
}

/**
 * Refuses a Pop out whose drafts, joined with a return of its Session the main window has not
 * filed, pass a handover's bounds, before another Session's pop-out closes for it. A closing
 * pop-out of the same Session gives its drafts back only once closed, and `keepGivenUp` refuses
 * those.
 */
function refuseJoinPastBounds(
  drafts: ReturnType<typeof createSessionPopOutDraftStore>,
  request: SessionPopOutOpenRequest,
) {
  if (!request.drafts) return
  if (drafts.joinPassesBounds(request.sessionId, request.drafts, request.filedReturnId)) {
    throw new ReturnedDraftsPastBoundsError()
  }
}

/** Whether `request` opens the Session `popOut` shows while it is open and not closing. */
function showsOpen(popOut: PopOut | null, request: MainWindowNavigationRequest) {
  return (
    request.kind === 'open-session' &&
    popOut?.sessionId === request.sessionId &&
    popOut.closing === null
  )
}

/**
 * The Session pop-out's controller (`docs/specs/session-pop-out.md`): at most one Session shows in
 * its own window, and a Session is in the main window or in the pop-out, never in both. This opens,
 * returns and closes it, tells every renderer window when that changes, carries the Session's
 * drafts between windows, and queues what the main window is asked to open. The main window pulls
 * both, as it pulls Session links, so nothing asked of a main window that is still loading, or
 * opened again for it, is lost.
 *
 * Every close is held while the pop-out gives its drafts once more, for a bounded time, then the
 * window is destroyed: its close button, `close`, a Return, a take-back and a second pop-out. A
 * quitting app and a pop-out whose renderer is gone close at once, so neither cancels Quit
 * (decision 17 drops the draft at quit).
 *
 * Its callers have been checked: `ipc/session-pop-out-handler.ts` answers each channel only for
 * the window role it names.
 */
export function createSessionPopOutController(dependencies: SessionPopOutDependencies) {
  const drafts = createSessionPopOutDraftStore()
  // A Session an open pop-out still shows is not opened in the main window (a Return closes it first).
  const mainWindowRequests = createMainWindowRequests(dependencies.revealMainWindow, (request) =>
    showsOpen(current, request),
  )
  const { ask: openInMainWindow } = mainWindowRequests
  let current: PopOut | null = null
  let announced: SessionId | null = null
  const { quitting, cancelled: quitCancelled } = watchQuit()
  let opening: Promise<unknown> = Promise.resolve()

  const state = () => {
    const value: SessionPopOutState = { sessionId: current?.sessionId ?? null }
    return value
  }
  /** Tells every renderer window which Session is popped out, once per change. */
  const announce = () => {
    const { sessionId } = state()
    if (sessionId === announced) return
    announced = sessionId
    broadcastToWindows('session-pop-out:changed', state())
  }

  /**
   * The pop-out is gone: its drafts wait for the main window, which hears so before the change, or
   * go with its archived or deleted Session.
   */
  function finish(popOut: PopOut) {
    if (popOut.closed) return
    popOut.closed = true
    popOut.stopTracking()
    if (current === popOut) current = null
    if (settleClosedDrafts(drafts, popOut, dependencies)) {
      broadcastToWindows('session-pop-out:drafts-returned', null)
    }
    announce()
  }

  const closeContext: CloseContext = { quitting, dependencies, finish }
  const closePopOut = (popOut: PopOut | null) => closePopOutWith(closeContext, popOut)

  async function openNow(request: SessionPopOutOpenRequest) {
    if (current?.sessionId === request.sessionId && current.closing === null) {
      // Its pop-out owns its drafts; ones sent now would be dropped.
      if (request.drafts) throw new SessionAlreadyPoppedOutError()
      focusWindow(current.window)
      return state()
    }
    refuseJoinPastBounds(drafts, request)
    await closePopOut(current)
    const popOut = openWithDrafts(request, dependencies, drafts)
    current = popOut
    watchPopOut(popOut, {
      closesAtOnce: quitting,
      close: (closing) => void closePopOut(closing),
      finish,
    })
    logger.info('Session popped out', { sessionId: request.sessionId })
    announce()
    return state()
  }

  /**
   * Closes the pop-out of `sessionId`, if it is the one open, for `reason`. A close already under
   * way takes a reason that drops or carries the drafts. Drafts of the Session that already wait
   * for the main window follow the same reason.
   */
  async function closeSession(sessionId: SessionId, reason: PopOutCloseReason) {
    if (current?.sessionId !== sessionId) {
      if (reason === 'discarded') drafts.forget(sessionId)
      if (reason === 'session-gone') drafts.markReturned(sessionId, true)
      return state()
    }
    current.reason = strongerCloseReason(current.reason, reason)
    await closePopOut(current)
    return state()
  }

  return {
    state,

    /**
     * Pops `request.sessionId` out with the drafts the main window gave up. A Session already
     * popped out goes back to being an ordinary row first; popping out the Session that already
     * is only brings its window forward. One open at a time, so two cannot both open a window.
     */
    open(request: SessionPopOutOpenRequest) {
      const result = opening.then(() => openNow(request))
      opening = result.catch(() => undefined)
      return result
    },

    /**
     * The pop-out gives its Session back: it closes, and the main window, opened again if it was
     * closed, is asked to open the Session with `request.search`.
     */
    async returnToMainWindow(request: SessionPopOutReturnRequest) {
      if (current?.sessionId !== request.sessionId) return state()
      // A main window first, opened again if it was closed: closing the last window quits the app
      // on Windows and Linux (flow 2). It takes the Session back as it opens it.
      openInMainWindow({ ...request, kind: 'open-session' })
      await closePopOut(current)
      return state()
    },

    /** The main window opens the popped-out Session: the pop-out closes and nothing navigates. */
    takeBack: (request: SessionPopOutSessionRequest) => closeSession(request.sessionId, 'closed'),

    ...sessionRemovalChannels(closeSession, (sessionId) =>
      dependencies.releaseParkedFollowUpEditHolds(sessionId),
    ),

    /** The app's shutdown failed and it stays open: closes hand their drafts over again. */
    quitCancelled,

    /**
     * Brings the pop-out forward when it shows `sessionId` and is not closing, as a click on that
     * Session's notification does; false otherwise.
     */
    focusSession: (sessionId: string) => focusIfShowing(current, sessionId),

    /** The pop-out asks the main window to do something it does not show, and stays. */
    openInMainWindow,

    /** The oldest request the main window was asked to act on. */
    takeMainWindowNavigationRequest: () => mainWindowRequests.take(),

    ...sessionPopOutDraftChannels(drafts, () => current, dependencies),
  }
}

export type SessionPopOutController = ReturnType<typeof createSessionPopOutController>
