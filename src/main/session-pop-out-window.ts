import type { SessionId } from '@shared/types/brand'
import type { SessionPopOutOpenRequest } from '@shared/types/session-pop-out'
import { hasSessionLinkScheme } from '@shared/utils/session-link'
import { openPopOutAppWindow } from './app-window-opening'
import { desktopWindows } from './desktop-shell/desktop-windows'
import { focusWindow } from './desktop-ui'
import { createLogger } from './logger'
import type { DesktopWindow } from './ports/desktop-shell/desktop-windows'
import type { createSessionPopOutDraftStore } from './session-pop-out-drafts'
import type { PopOutWindowPlacement } from './session-pop-out-placement-memory'

/**
 * The Session pop-out's window as its controller (`session-pop-out.ts`) runs it: opening it with
 * its drafts, watching it, and closing it, which hands its drafts and Follow-up edit holds over.
 */

const logger = createLogger('session-pop-out')

/** How long a closing pop-out has to give its drafts once more before it is destroyed anyway. */
const FINAL_DRAFTS_TIMEOUT_MS = 1500

export interface SessionPopOutDependencies {
  /** Focuses the main window, or opens it again once it has closed (`main-window-lifecycle.ts`). */
  readonly revealMainWindow: () => void
  /** The window icon on Windows and Linux. */
  readonly appIconPath: string
  /** Where a link the pop-out's page opens goes, as for the main window. */
  readonly openLink: (url: string) => void
  /**
   * Parks the Follow-up edit holds a page renews with the main process (ADR 0044), which renews
   * them until a composer adopts them, so the holds of a closing pop-out are not released with its
   * page while its drafts wait for a main window that may be closed or still loading.
   */
  readonly parkFollowUpEditHolds: (fromSurfaceId: number) => void
  /**
   * Releases the parked holds of a Session the user archived or deleted, or that is gone, or only
   * `holdId`, which no draft names any more.
   */
  readonly releaseParkedFollowUpEditHolds: (sessionId: SessionId, holdId?: string) => void
  /**
   * The main window took a Session's returned drafts: its parked holds go to that window's page,
   * the one its drafts name to be adopted there, any other released. All are released when
   * `samePage` says the page that read the drafts is gone.
   */
  readonly handOverParkedFollowUpEditHolds: (
    toSurfaceId: number,
    sessionId: SessionId,
    adoptHoldId: string | undefined,
    samePage: () => boolean,
  ) => void
  /** True, when called later, while the surface still shows the page it shows now. */
  readonly windowPageCheck: (surfaceId: number) => () => boolean
  /** Where a pop-out opens, and remembering where the user leaves it (decision 11). */
  readonly placement: PopOutWindowPlacement
}

/**
 * Why a pop-out closes, which decides where its drafts go: `closed` (its close button, Return to
 * app, a take-back, a second pop-out) hands them to the main window; `session-gone` (its Session
 * was deleted elsewhere) hands them over to be carried to New session, as the main window does for
 * a Session the Host removed; `discarded` (the user archived or deleted it) drops them.
 */
export type PopOutCloseReason = 'closed' | 'session-gone' | 'discarded'

/** The open pop-out, from its window opening until it closes. */
export interface PopOut {
  readonly window: DesktopWindow
  /** Its page's id, read while the window lives: Electron's getter throws once it is destroyed. */
  readonly contentsId: number
  readonly sessionId: SessionId
  /** Set once a close began; every later close waits for the same one. */
  closing: Promise<void> | null
  closed: boolean
  rendererGone: boolean
  /** Why it closes; a later reason that drops or carries the drafts wins over `closed`. */
  reason: PopOutCloseReason
  /** Ends the wait for the drafts it was asked to give as it closes. */
  finalDraftsArrived: (() => void) | null
  /** Stops remembering where the user moves it, and writes its last place. */
  readonly stopTracking: () => void
}

/**
 * Asks the closing pop-out for its drafts once more, or to drop them when its Session is gone;
 * settles when it answers or time runs out.
 */
function askForFinalDrafts(popOut: PopOut) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      popOut.finalDraftsArrived = null
      resolve()
    }
    const timer = setTimeout(done, FINAL_DRAFTS_TIMEOUT_MS)
    popOut.finalDraftsArrived = done
    popOut.window.webContents.send('session-pop-out:drafts-requested', {
      sessionId: popOut.sessionId,
      discard: popOut.reason === 'discarded',
    })
  })
}

/** Opens the pop-out's window for `request`; nothing watches or announces it yet. */
function openPopOut(request: SessionPopOutOpenRequest, dependencies: SessionPopOutDependencies) {
  const window = openPopOutAppWindow({
    sessionId: request.sessionId,
    ...(request.branchId === undefined ? {} : { branchId: request.branchId }),
    ...(request.nodeId === undefined ? {} : { nodeId: request.nodeId }),
    appIconPath: dependencies.appIconPath,
    bounds: dependencies.placement.openingBounds(),
    openLink: (url) => {
      dependencies.openLink(url)
      // The pop-out floats above other apps: a Session link opened there brings the main window
      // forward, or opens it again, as one from the operating system does.
      if (hasSessionLinkScheme(url)) dependencies.revealMainWindow()
    },
  })
  const popOut: PopOut = {
    window,
    contentsId: window.webContents.id,
    sessionId: request.sessionId,
    closing: null,
    closed: false,
    rendererGone: false,
    reason: 'closed',
    finalDraftsArrived: null,
    stopTracking: dependencies.placement.track(window),
  }
  return popOut
}

/**
 * Files the drafts the main window gave up, with any that came back earlier and it has not filed,
 * or claims those that came back earlier, and opens the window. Joined past a handover's bounds,
 * they are refused before the store changes (`ReturnedDraftsPastBoundsError`). The controller
 * checks that before it closes another Session's pop-out; this check catches drafts that a closing
 * pop-out of this Session gave back as it closed. A failed open puts them back as they were: the
 * main window keeps its own copy, and a later pop-out must not read this one. Once it opens, the
 * parked hold of a returned Follow-up edit that no draft names any more ends: one the main
 * window's own edit replaced, or one of a return it filed past its text. No composer would adopt
 * it, and its queue would wait for the parked deadline.
 */
export function openWithDrafts(
  request: SessionPopOutOpenRequest,
  dependencies: SessionPopOutDependencies,
  drafts: ReturnType<typeof createSessionPopOutDraftStore>,
) {
  const { putBack, unnamedHoldId } = request.drafts
    ? drafts.keepGivenUp(request.sessionId, request.drafts, request.filedReturnId)
    : drafts.claim(request.sessionId, request.filedReturnId)
  let popOut: PopOut
  try {
    popOut = openPopOut(request, dependencies)
  } catch (error) {
    putBack()
    throw error
  }
  if (unnamedHoldId !== undefined) {
    dependencies.releaseParkedFollowUpEditHolds(request.sessionId, unnamedHoldId)
  }
  return popOut
}

/**
 * Watches the pop-out's window. A close of its own (its close button, Mod+W) is held and run as
 * the controller's close, unless `closesAtOnce`; a close the controller did not run (Quit, a
 * crashed renderer) ends when its page is destroyed.
 */
export function watchPopOut(
  popOut: PopOut,
  handlers: {
    readonly closesAtOnce: () => boolean
    readonly close: (popOut: PopOut) => void
    readonly finish: (popOut: PopOut) => void
  },
) {
  const contents = popOut.window.webContents
  contents.on('render-process-gone', () => {
    popOut.rendererGone = true
    popOut.finalDraftsArrived?.()
  })
  // A crashed page loaded again (a development build's reload) can give its drafts again.
  contents.on('did-navigate', () => {
    popOut.rendererGone = false
  })
  contents.once('destroyed', () => {
    popOut.finalDraftsArrived?.()
    handlers.finish(popOut)
  })
  desktopWindows.holdClose(popOut.window, () => {
    if (handlers.closesAtOnce() || popOut.rendererGone) return 'close'
    handlers.close(popOut)
    return 'hold'
  })
}

/** What closing a pop-out needs from its controller. */
export interface CloseContext {
  readonly quitting: () => boolean
  readonly dependencies: SessionPopOutDependencies
  readonly finish: (popOut: PopOut) => void
}

/**
 * Closes the pop-out; the Session it showed is an ordinary row again. Its drafts go to the main
 * window and its Follow-up edit holds are parked for the composer that adopts them, unless its
 * Session is gone (`PopOutCloseReason`). The window is destroyed even when that hand-over throws,
 * and the close never rejects.
 */
export function closePopOutWith(context: CloseContext, popOut: PopOut | null) {
  if (popOut === null) return Promise.resolve()
  if (popOut.closed) {
    // Closed, and its window still here: destroying it failed. Try again.
    destroyQuietly(popOut.window)
    return Promise.resolve()
  }
  popOut.closing ??= closeNow(context, popOut).finally(() => {
    // A window that outlived its close can be closed again, and a Session it showed popped out.
    if (!popOut.window.isDestroyed()) popOut.closing = null
  })
  return popOut.closing
}

function destroyQuietly(window: PopOut['window']) {
  try {
    desktopWindows.destroy(window)
  } catch (error) {
    logger.warn('The pop-out window could not be destroyed', { error: String(error) })
  }
}

function closeNow(context: CloseContext, popOut: PopOut) {
  return (async () => {
    try {
      // A request that cannot reach the page (its frame is gone) still parks and finishes: the
      // drafts it synced last go back, and an open Follow-up edit is kept.
      if (!context.quitting() && !popOut.rendererGone) {
        await askForFinalDrafts(popOut).catch((error: unknown) => {
          logger.warn('Could not ask the closing pop-out for its drafts', { error: String(error) })
        })
      }
      // Parked, not given to the main window: it may be closed, or loading, and a page that has not
      // committed its first navigation releases what it was given.
      if (popOut.reason === 'closed' && !popOut.window.isDestroyed()) {
        context.dependencies.parkFollowUpEditHolds(popOut.contentsId)
      }
      context.finish(popOut)
    } catch (error) {
      logger.warn('A pop-out closed without handing over everything', { error: String(error) })
    } finally {
      // Whatever failed, the window goes: a held window above every app that nothing can close is
      // worse than a draft or a Follow-up edit hold that did not move.
      destroyQuietly(popOut.window)
    }
  })()
}

/**
 * A closed pop-out's drafts wait for the main window, to be filed or, for a Session deleted
 * elsewhere, carried to New session; or they go with a Session the user archived or deleted. True
 * when they wait. When none wait after a close, no window takes its parked Follow-up edit holds,
 * so they end now rather than at the parked deadline.
 */
export function settleClosedDrafts(
  drafts: ReturnType<typeof createSessionPopOutDraftStore>,
  popOut: PopOut,
  dependencies: Pick<SessionPopOutDependencies, 'releaseParkedFollowUpEditHolds'>,
) {
  if (popOut.reason === 'discarded') {
    drafts.forget(popOut.sessionId)
    return false
  }
  const waiting = drafts.markReturned(popOut.sessionId, popOut.reason === 'session-gone')
  if (!waiting && popOut.reason === 'closed') {
    dependencies.releaseParkedFollowUpEditHolds(popOut.sessionId)
  }
  return waiting
}

/** Brings `popOut` forward when it shows `sessionId` and is not closing; false otherwise. */
export function focusIfShowing(popOut: PopOut | null, sessionId: string) {
  if (popOut?.sessionId !== sessionId || popOut.closing !== null) return false
  focusWindow(popOut.window)
  return true
}
