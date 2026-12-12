import type { SessionId } from '@shared/types/brand'
import type { WindowRole } from '@shared/window-role-argument'
import type { DesktopWindow } from './ports/desktop-shell/desktop-windows'
import type { RendererSurface } from './ports/desktop-shell/renderer-surfaces'

/**
 * The app's renderer windows: the windows that load the app's own page and preload. The process
 * owns other windows too (the Browser preview's picture-in-picture viewers, the popups its pages
 * open); they show no app page, so they never get app events, own an app dialog or stand in for
 * the main window. A window is a renderer window once it is registered here, and stops being one
 * when its page is destroyed.
 *
 * Each renderer window has a role: the main window, or the Session pop-out, which shows the chat
 * of one Session (`docs/specs/session-pop-out.md`). There is at most one of each.
 */
let registeredMainWindow: DesktopWindow | null = null
let registeredPopOut: { readonly window: DesktopWindow; readonly sessionId: SessionId } | null =
  null

/**
 * Pages whose renderer crashed or was killed and has not loaded again. Their window stays until it
 * is closed, but its frame is gone, and Electron warns on every event sent to it ("Render frame was
 * disposed before WebFrameMain could be accessed").
 */
const gonePages = new Set<number>()

function isLive(window: DesktopWindow) {
  return !window.isDestroyed() && !window.webContents.isDestroyed()
}

const pageGoneListeners = new Set<(pageId: number) => void>()

/**
 * Calls `listener` with a renderer window's page id each time what its page knew is gone: the page
 * loaded again (a reload), or it was destroyed. One listener per page serves every module that
 * keeps something per renderer window: a page has many `destroyed` listeners of its own already,
 * and Node warns past ten.
 */
export function onRendererPageGone(listener: (pageId: number) => void) {
  pageGoneListeners.add(listener)
  return () => {
    pageGoneListeners.delete(listener)
  }
}

function pageGone(id: number) {
  for (const listener of pageGoneListeners) listener(id)
}

const windowsChangedListeners = new Set<() => void>()

/** Calls `listener` after a renderer window opened or closed. */
export function onRendererWindowsChanged(listener: () => void) {
  windowsChangedListeners.add(listener)
  return () => {
    windowsChangedListeners.delete(listener)
  }
}

function windowsChanged() {
  for (const listener of windowsChangedListeners) listener()
}

function watchPage(page: RendererSurface, unregister: () => void) {
  const { id } = page
  page.on('render-process-gone', () => gonePages.add(id))
  page.on('did-navigate', () => {
    gonePages.delete(id)
    pageGone(id)
  })
  page.once('destroyed', () => {
    gonePages.delete(id)
    unregister()
    pageGone(id)
    windowsChanged()
  })
}

/** Records the main window the app just opened, in place of one that closed before it. */
export function registerMainWindow(window: DesktopWindow) {
  registeredMainWindow = window
  watchPage(window.webContents, () => {
    if (registeredMainWindow === window) registeredMainWindow = null
  })
  windowsChanged()
}

/**
 * Records the Session pop-out the app just opened. It stays the pop-out until its page is
 * destroyed, closing or not, so a pop-out whose page hangs as it closes is still found and
 * destroyed (`session-pop-out.ts`).
 */
export function registerPopOutWindow(window: DesktopWindow, sessionId: SessionId) {
  const popOut = { window, sessionId }
  registeredPopOut = popOut
  watchPage(window.webContents, () => {
    if (registeredPopOut === popOut) registeredPopOut = null
  })
  windowsChanged()
}

/** The main window, or `null` before it opens and after it closes. */
export function mainWindow() {
  const window = registeredMainWindow
  return window !== null && isLive(window) ? window : null
}

/** The Session pop-out and the Session it shows, or `null` while none is open. */
export function popOutWindow() {
  const popOut = registeredPopOut
  return popOut !== null && isLive(popOut.window) ? popOut : null
}

/** Every live renderer window whose page runs, the ones app events are sent to. */
export function rendererWindows() {
  const main = mainWindow()
  const popOut = popOutWindow()
  return [...(main === null ? [] : [main]), ...(popOut === null ? [] : [popOut.window])].filter(
    (window) => !gonePages.has(window.webContents.id),
  )
}

export function isRendererWindow(window: DesktopWindow) {
  return rendererWindows().some((rendererWindow) => rendererWindow.id === window.id)
}

/**
 * The role of the renderer window that shows `surface`, or `null` for any other page. Main wrote
 * each role into its window's renderer arguments, so an IPC handler can trust this answer about a
 * caller where it cannot trust anything the caller sends.
 */
export function windowRoleOf(surface: RendererSurface) {
  if (mainWindow()?.webContents.id === surface.id) {
    const role: WindowRole = { kind: 'main' }
    return role
  }
  const popOut = popOutWindow()
  if (popOut?.window.webContents.id !== surface.id) return null
  const role: WindowRole = { kind: 'pop-out', sessionId: popOut.sessionId }
  return role
}
