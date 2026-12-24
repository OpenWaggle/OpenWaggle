import { type AppWindowRequest, openMainAppWindow } from './app-window-opening'
import { mainWindow } from './app-windows'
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
export function createMainWindowLifecycle(request: AppWindowRequest<MainWindowRequest>) {
  let openedAtStartup = false

  const open = (comesForward: boolean) => {
    openMainAppWindow(comesForward ? { ...request, comesForward } : request)
  }
  const closedSinceStartup = () => openedAtStartup && mainWindow() === null

  return {
    /** Startup opens the main window, once. */
    openAtStartup: () => {
      open(false)
      openedAtStartup = true
    },
    /**
     * A second launch, a Session link, a notification click or the Session pop-out handing a
     * Session back: bring the main window in front of every app, or reopen it in front once it
     * has closed.
     */
    reveal: () => {
      if (closedSinceStartup()) open(true)
      else focusExistingWindow()
    },
    /**
     * A Dock click (`activate`): reopen the main window once it has closed. It focuses nothing;
     * the system brings the app forward.
     */
    activate: () => {
      if (closedSinceStartup()) open(false)
    },
  }
}
