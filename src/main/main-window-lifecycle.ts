import { mainWindow, registerMainWindow } from './app-windows'
import { desktopWindows } from './desktop-shell/desktop-windows'
import { webSecurity } from './desktop-shell/web-security'
import { focusExistingWindow } from './desktop-ui'
import type { MainWindowRequest } from './ports/desktop-shell/desktop-windows'

/**
 * Opens the main window and reopens it after it closed. Until startup has opened it, a later
 * launch or a Dock click opens nothing, since startup is about to. After that they reopen the main
 * window when `app-windows.ts` has none, whatever other windows are open. A Browser preview's
 * picture-in-picture windows and popups close with the main window, but they are windows of their
 * own and finish closing after it, so a count of open windows cannot say whether the main window is
 * among them.
 */
export function createMainWindowLifecycle(request: MainWindowRequest) {
  let openedAtStartup = false

  const open = () => {
    const window = desktopWindows.openMainWindow(request)
    registerMainWindow(window)
    webSecurity.guardEmbeddedFrames(window.webContents)
  }
  const closedSinceStartup = () => openedAtStartup && mainWindow() === null

  return {
    /** Startup opens the main window, once. */
    openAtStartup: () => {
      open()
      openedAtStartup = true
    },
    /**
     * A second launch, a Session link or a notification click: focus the main window, or reopen
     * it once it has closed.
     */
    reveal: () => {
      if (closedSinceStartup()) open()
      else focusExistingWindow()
    },
    /**
     * A Dock click (`activate`): reopen the main window once it has closed. It focuses nothing;
     * the system brings the app forward.
     */
    activate: () => {
      if (closedSinceStartup()) open()
    },
  }
}
