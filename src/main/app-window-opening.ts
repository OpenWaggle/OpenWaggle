import { registerMainWindow, registerPopOutWindow } from './app-windows'
import { desktopWindows } from './desktop-shell/desktop-windows'
import { webSecurity } from './desktop-shell/web-security'
import type {
  DesktopWindow,
  MainWindowRequest,
  PopOutWindowRequest,
} from './ports/desktop-shell/desktop-windows'

/**
 * Every app window opens here, the main window and a Session pop-out alike: registered with its
 * role in `app-windows.ts`, and with its embedded frames confined (inline visualizations and MCP
 * App frames) before its page can create one. The adapter opens the window; confining its frames
 * is app policy, so it is not left to each caller.
 */
function openAppWindow(open: () => DesktopWindow, register: (window: DesktopWindow) => void) {
  const window = open()
  register(window)
  try {
    webSecurity.guardEmbeddedFrames(window.webContents)
  } catch (error) {
    // A window whose frames cannot be confined does not stay open, registered and unannounced.
    desktopWindows.destroy(window)
    throw error
  }
  return window
}

export function openMainAppWindow(request: MainWindowRequest) {
  return openAppWindow(() => desktopWindows.openMainWindow(request), registerMainWindow)
}

export function openPopOutAppWindow(request: PopOutWindowRequest) {
  return openAppWindow(
    () => desktopWindows.openPopOutWindow(request),
    (window) => registerPopOutWindow(window, request.sessionId),
  )
}
