import type { BundledNotificationSoundId } from '@shared/types/desktop-notification'
import type {
  MessageBoxRequest,
  OpenDialogRequest,
  SaveDialogRequest,
} from './ports/desktop-shell/dialogs'
import type { DesktopBitmap, DesktopWindow } from './ports/desktop-shell/desktop-windows'
import type { RendererSurface } from './ports/desktop-shell/renderer-surfaces'
import type {
  SystemNotificationHandlers,
  SystemNotificationRequest,
} from './ports/desktop-shell/system-notifications'
import { isRendererWindow, mainWindow } from './app-windows'
import {
  AutomationDesktopUiError,
  assertExternalApplicationLaunchAllowed,
  isAutomationMode,
} from './desktop-automation-policy'
import { desktopDialogs } from './desktop-shell/dialogs'
import { desktopWindows } from './desktop-shell/desktop-windows'
import { osShell } from './desktop-shell/os-shell'
import { systemIntegration } from './desktop-shell/system-integration'
import { systemNotifications } from './desktop-shell/system-notifications'
import { launchDetachedProcess } from './boot/detached-process'
import {
  type ExternalEditorOpenRequest,
  openWorkspaceFileInExternalEditor,
} from './adapters/workspace-external-editor-launcher'
import { getSafeChildEnv } from './env'
import { desktopAppLaunchCommand } from './session-link-forwarding'

/**
 * The audited desktop UI boundary of the main process. Everything OS-visible goes through here,
 * on top of the desktop shell ports, so the non-disruptive automation policy
 * (`desktop-automation-policy.ts`) applies to every call: under automation each one fails closed
 * or does nothing.
 */
export { AutomationDesktopUiError, assertExternalApplicationLaunchAllowed, isAutomationMode }
export { launchHeadlessBackgroundProcess } from './headless-background-process'

/** The app window that has keyboard focus, a picture-in-picture viewer included. */
export function getFocusedBrowserWindow() {
  return desktopWindows.focused()
}

/** The renderer window (`app-windows.ts`) that has keyboard focus, or `null`. */
export function getFocusedRendererWindow() {
  const window = desktopWindows.focused()
  return window !== null && isRendererWindow(window) ? window : null
}

export function browserWindowFromWebContents(surface: RendererSurface) {
  return desktopWindows.fromSurface(surface)
}

/** Brings a window to the front; automation never touches the screen. */
export function focusWindow(window: DesktopWindow) {
  if (isAutomationMode()) return
  desktopWindows.focus(window)
}

/** Brings the main window to the front; automation never touches the screen. */
export function focusExistingWindow() {
  const window = mainWindow()
  if (window) focusWindow(window)
}

export function openExternal(url: string) {
  return osShell.openExternal(url)
}

export function openPath(targetPath: string) {
  return osShell.openPath(targetPath)
}

export function revealPath(targetPath: string) {
  osShell.showItemInFolder(targetPath)
}

export function showItemInFolder(targetPath: string) {
  return osShell.showItemInFolder(targetPath)
}

export function launchExternalApplication(command: string, args: readonly string[]) {
  assertExternalApplicationLaunchAllowed()
  return launchDetachedProcess({ command, args, environment: getSafeChildEnv() })
}

/**
 * Opens a file in the external editor `request` names: the app builds the editor's command line
 * from its own definitions.
 */
export function openInExternalEditor(request: ExternalEditorOpenRequest) {
  return openWorkspaceFileInExternalEditor(request, launchExternalApplication)
}

/**
 * Starts this app's own executable, on the Session `link` names when there is one (ADR 0056), for
 * an Electron-run Host or for a Host that asked over the desktop relay (ADR 0090).
 */
export function openDesktopApp(link: string | null) {
  const { command, args } = desktopAppLaunchCommand(process.execPath, link)
  return launchExternalApplication(command, args)
}

export function showErrorBox(title: string, content: string) {
  desktopDialogs.showErrorBox(title, content)
}

export function showMessageBox(ownerWindow: DesktopWindow | null, options: MessageBoxRequest) {
  return desktopDialogs.showMessageBox(ownerWindow, options)
}

export function showOpenDialog(ownerWindow: DesktopWindow | null, options: OpenDialogRequest) {
  return desktopDialogs.showOpenDialog(ownerWindow, options)
}

export function showSaveDialog(ownerWindow: DesktopWindow | null, options: SaveDialogRequest) {
  return desktopDialogs.showSaveDialog(ownerWindow, options)
}

export type NativeNotificationOptions = SystemNotificationRequest
export type NativeNotificationHandlers = SystemNotificationHandlers

export function nativeNotificationsSupported() {
  return systemNotifications.isSupported()
}

/**
 * Show an operating-system notification (ADR 0062). Returns null when the system cannot show one
 * or the run is automated, which never reaches the desktop.
 */
export function showNativeNotification(
  options: NativeNotificationOptions,
  handlers: NativeNotificationHandlers = {},
) {
  return systemNotifications.show(options, handlers)
}

/** Remove a delivered notification from Notification Center (macOS keeps it otherwise). */
export function removeDeliveredNativeNotification(id: string) {
  systemNotifications.removeDelivered(id)
}

/** The Dock (macOS) or launcher (Linux, where supported) count; 0 hides it. */
export function setApplicationBadgeCount(count: number) {
  if (isAutomationMode()) return
  systemIntegration.setBadgeCount(count)
}

/** The Windows taskbar overlay; null removes it. */
export function setWindowOverlayIcon(
  window: DesktopWindow,
  bitmap: DesktopBitmap | null,
  description: string,
) {
  if (isAutomationMode()) return
  desktopWindows.setOverlayIcon(window, bitmap, description)
}

/**
 * A bundled Notification sound, which the window synthesizes itself. The native notification
 * guard never sees it, so a hidden automation window would otherwise play it out loud.
 */
export function sendNotificationSoundToWindow(
  window: DesktopWindow,
  sound: BundledNotificationSoundId,
) {
  if (isAutomationMode()) return
  window.webContents.send('desktop-notifications:play-sound', { sound })
}

/** The system alert sound, for a System default Notification sound with nothing shown. */
export function playSystemAlertSound() {
  if (isAutomationMode()) return
  osShell.beep()
}

/** Opens the operating system's notification settings, where it has a page for them. */
export function openSystemNotificationSettings() {
  const url =
    process.platform === 'darwin'
      ? 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
      : process.platform === 'win32'
        ? 'ms-settings:notifications'
        : null
  if (!url || isAutomationMode()) return Promise.resolve()
  return osShell.openExternal(url)
}
