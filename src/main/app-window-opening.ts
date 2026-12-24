import { appWindowBackgroundColor } from './app-appearance'
import { registerMainWindow, registerPopOutWindow } from './app-windows'
import { desktopWindows } from './desktop-shell/desktop-windows'
import { webSecurity } from './desktop-shell/web-security'
import type {
  AppWindowLook,
  DesktopWindow,
  MainWindowRequest,
  PopOutWindowRequest,
} from './ports/desktop-shell/desktop-windows'

/** A window request as its caller makes it; the look is the app's (`app-appearance.ts`). */
export type AppWindowRequest<Request extends AppWindowLook> = Omit<Request, keyof AppWindowLook>

function look() {
  const result: AppWindowLook = { backgroundColor: appWindowBackgroundColor() }
  return result
}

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

export function openMainAppWindow(request: AppWindowRequest<MainWindowRequest>) {
  return openAppWindow(
    () => desktopWindows.openMainWindow({ ...request, ...look() }),
    registerMainWindow,
  )
}

export function openPopOutAppWindow(request: AppWindowRequest<PopOutWindowRequest>) {
  return openAppWindow(
    () => desktopWindows.openPopOutWindow({ ...request, ...look() }),
    (window) => registerPopOutWindow(window, request.sessionId),
  )
}
