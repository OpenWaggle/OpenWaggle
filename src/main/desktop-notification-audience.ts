import { mainWindow, onRendererPageGone, popOutWindow, windowRoleOf } from './app-windows'
import { getFocusedBrowserWindow, getFocusedRendererWindow } from './desktop-ui'
import type { DesktopNotificationAudience } from './domain/desktop-notifications/desktop-notification-presentation'
import type { RendererSurface } from './ports/desktop-shell/renderer-surfaces'

/**
 * Where the person is, per renderer window (`docs/specs/session-pop-out.md`, "Notifications, links
 * and focus"): each window reports the Session it shows, kept by its `webContents` id until that
 * page is destroyed. A reopened main window gets a new id and reports again.
 */
const viewingByWindow = new Map<number, string | null>()
// A reloaded page reports again; until it does, it shows no Session.
onRendererPageGone((pageId) => viewingByWindow.delete(pageId))

/**
 * Records the Session the window of `surface` shows. Only renderer windows count, and a pop-out
 * can only show its own Session, whatever its page says.
 */
export function setWindowViewingSession(surface: RendererSurface, sessionId: string | null) {
  const role = windowRoleOf(surface)
  if (role === null) return
  const shown = role.kind === 'pop-out' && sessionId !== null ? role.sessionId : sessionId
  viewingByWindow.set(surface.id, shown)
}

function viewingIn(surface: RendererSurface | null) {
  return surface === null ? null : (viewingByWindow.get(surface.id) ?? null)
}

/**
 * The focus rule's audience (decision 18): the Session the focused renderer window shows. A
 * focused window that shows no app page, such as a Browser preview picture-in-picture viewer,
 * stands for the main window, whose preview it shows.
 */
export function desktopNotificationAudience() {
  const focused = getFocusedBrowserWindow()
  const focusedRenderer = getFocusedRendererWindow()
  const viewingWindow = focusedRenderer ?? (focused === null ? null : mainWindow())
  const audience: DesktopNotificationAudience = {
    focused: focused !== null,
    viewingSessionId: viewingIn(viewingWindow?.webContents ?? null),
    windowAvailable: soundWindow() !== null,
  }
  return audience
}

/**
 * The one window that plays an app sound: the focused renderer window, else the main window, else
 * the pop-out. Never two, so a sound is never heard twice.
 */
export function soundWindow() {
  return getFocusedRendererWindow() ?? mainWindow() ?? popOutWindow()?.window ?? null
}

/** The window that carries the Windows badge overlay: the main window, else the pop-out. */
export function overlayWindow() {
  return mainWindow() ?? popOutWindow()?.window ?? null
}
