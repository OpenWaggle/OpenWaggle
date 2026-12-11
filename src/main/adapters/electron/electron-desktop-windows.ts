import { BrowserWindow, nativeImage, screen } from 'electron'
import { isAutomationMode } from '../../desktop-automation-policy'
import type { DesktopWindowsShape } from '../../ports/desktop-shell/desktop-windows'
import { createMainWindow } from './electron-main-window'
import { createPopOutWindow } from './electron-pop-out-window'
import { installElectronWindowShortcuts } from './electron-window-shortcuts'
import {
  browserWindowFromWebContents,
  electronWebContentsOf,
  electronWindowOf,
  focusWindow,
  installAutomationDesktopUiBlockers,
  revealBrowserWindowInactive,
  revealWindow,
} from './electron-window-policy'

/**
 * How long after Windows asks to end the session a window still lets every close through. A session
 * still running then was cancelled; Windows gives an app 5 seconds to answer before it asks the
 * user.
 */
const SESSION_END_CANCEL_GRACE_MS = 30_000

/*
 * A window is looked up by its id, which Electron keeps answering after `destroy()`, while
 * `BrowserWindow.fromId` of a destroyed window is `null` (Electron 45.4.1): the lookup itself
 * answers for a window that is gone, so none asks `isDestroyed()` first. Removing a listener from a
 * destroyed window does not throw either (the same probe): each stop function removes its listeners
 * whether or not the window is still there.
 */
function requireWindow(window: Parameters<typeof electronWindowOf>[0]) {
  const electronWindow = electronWindowOf(window)
  if (!electronWindow) throw new Error('The window was closed.')
  return electronWindow
}

export const electronDesktopWindows: DesktopWindowsShape = {
  installWindowPolicy: installAutomationDesktopUiBlockers,
  installWindowShortcuts: installElectronWindowShortcuts,
  openMainWindow: (request) => createMainWindow(request),
  openPopOutWindow: (request) => createPopOutWindow(request),
  close: (window) => electronWindowOf(window)?.close(),
  destroy: (window) => electronWindowOf(window)?.destroy(),
  holdClose: (window, onCloseRequested) => {
    const electronWindow = requireWindow(window)
    // Windows ends the session (log off, restart, shut down) with no `before-quit`: from then on
    // no close is held, or a held window could keep the session from ending. The user can still
    // cancel once Windows asks (`query-session-end`), and Electron does not say so: a session
    // still running a while later was not ended, and closes are held again.
    let sessionEnding = false
    let askedAt: ReturnType<typeof setTimeout> | null = null
    const stopAsking = () => {
      if (askedAt !== null) clearTimeout(askedAt)
      askedAt = null
    }
    const onSessionEnd = () => {
      stopAsking()
      sessionEnding = true
    }
    const onQuerySessionEnd = () => {
      onSessionEnd()
      askedAt = setTimeout(() => {
        askedAt = null
        sessionEnding = false
      }, SESSION_END_CANCEL_GRACE_MS)
      askedAt.unref?.()
    }
    const onClose = (event: { preventDefault: () => void }) => {
      if (!sessionEnding && onCloseRequested() === 'hold') event.preventDefault()
    }
    electronWindow.on('close', onClose)
    electronWindow.on('query-session-end', onQuerySessionEnd)
    electronWindow.on('session-end', onSessionEnd)
    return () => {
      stopAsking()
      electronWindow.removeListener('close', onClose)
      electronWindow.removeListener('query-session-end', onQuerySessionEnd)
      electronWindow.removeListener('session-end', onSessionEnd)
    }
  },
  boundsOf: (window) => electronWindowOf(window)?.getBounds() ?? null,
  restingBoundsOf: (window) => {
    const electronWindow = electronWindowOf(window)
    if (!electronWindow) return null
    const away =
      electronWindow.isMinimized() || electronWindow.isMaximized() || electronWindow.isFullScreen()
    return away ? null : electronWindow.getNormalBounds()
  },
  onBoundsChanged: (window, listener) => {
    const electronWindow = requireWindow(window)
    // `move` and `resize`, not `moved` and `resized`, which Linux does not emit.
    electronWindow.on('move', listener)
    electronWindow.on('resize', listener)
    return () => {
      electronWindow.removeListener('move', listener)
      electronWindow.removeListener('resize', listener)
    }
  },
  displayWorkAreas: () => {
    const primary = screen.getPrimaryDisplay()
    const others = screen.getAllDisplays().filter((display) => display.id !== primary.id)
    return [primary, ...others].map((display) => display.workArea)
  },
  focused: () => BrowserWindow.getFocusedWindow(),
  fromSurface: (surface) => {
    const contents = electronWebContentsOf(surface)
    return contents ? browserWindowFromWebContents(contents) : null
  },
  reveal: (window) => revealWindow(requireWindow(window)),
  revealInactive: (window) => revealBrowserWindowInactive(requireWindow(window)),
  focus: (window) => focusWindow(requireWindow(window)),
  setOverlayIcon: (window, bitmap, description) => {
    if (isAutomationMode()) return
    const image = bitmap
      ? nativeImage.createFromBitmap(bitmap.pixels, { width: bitmap.width, height: bitmap.height })
      : null
    requireWindow(window).setOverlayIcon(image, description)
  },
}
