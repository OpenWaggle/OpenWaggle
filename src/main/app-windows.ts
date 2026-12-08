import type { DesktopWindow } from './ports/desktop-shell/desktop-windows'

/**
 * The app's renderer windows: the windows that load the app's own page and preload. The process
 * owns other windows too (the Browser preview's picture-in-picture viewers, the popups its pages
 * open); they show no app page, so they never get app events, own an app dialog or stand in for
 * the main window. A window is a renderer window once it is registered here, and stops being one
 * when its page is destroyed.
 */
let registeredMainWindow: DesktopWindow | null = null

function isLive(window: DesktopWindow) {
  return !window.isDestroyed() && !window.webContents.isDestroyed()
}

/** Records the main window the app just opened, in place of one that closed before it. */
export function registerMainWindow(window: DesktopWindow) {
  registeredMainWindow = window
  window.webContents.once('destroyed', () => {
    if (registeredMainWindow === window) registeredMainWindow = null
  })
}

/** The main window, or `null` before it opens and after it closes. */
export function mainWindow() {
  const window = registeredMainWindow
  return window !== null && isLive(window) ? window : null
}

/** Every live renderer window, the ones app events are sent to. */
export function rendererWindows() {
  const window = mainWindow()
  return window === null ? [] : [window]
}

export function isRendererWindow(window: DesktopWindow) {
  return rendererWindows().some((rendererWindow) => rendererWindow.id === window.id)
}
