import type {
  SystemNotificationHandle,
  SystemNotificationHandlers,
  SystemNotificationRequest,
} from '../ports/desktop-shell/system-notifications'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * The few things Host code asks the person's desktop to do: open a page, reveal or open a file,
 * start an application, post a notification. The desktop app binds `desktop-ui.ts`, with its
 * automation policy; the standalone Host binds `makeNodeHostDesktopUi`, which asks the attached
 * desktop app over the desktop relay, then prints a link or refuses (ADR 0084).
 */
export interface HostDesktopUiShape {
  readonly openExternal: (url: string) => Promise<void>
  readonly showItemInFolder: (targetPath: string) => Promise<void>
  readonly launchExternalApplication: (command: string, args: readonly string[]) => Promise<void>
  /** `null` when nothing was shown. */
  readonly showNativeNotification: (
    options: SystemNotificationRequest,
    handlers?: SystemNotificationHandlers,
  ) => SystemNotificationHandle | null
  readonly removeDeliveredNativeNotification: (id: string) => void
}

const slot = hostShellSlot(
  'desktop UI',
  hasFunctions<HostDesktopUiShape>(
    'openExternal',
    'showItemInFolder',
    'launchExternalApplication',
    'showNativeNotification',
    'removeDeliveredNativeNotification',
  ),
)

export const bindHostDesktopUi = slot.bind

export function openExternal(url: string) {
  return slot.current().openExternal(url)
}

export function showItemInFolder(targetPath: string) {
  return slot.current().showItemInFolder(targetPath)
}

export function launchExternalApplication(command: string, args: readonly string[]) {
  return slot.current().launchExternalApplication(command, args)
}

export function showNativeNotification(
  options: SystemNotificationRequest,
  handlers: SystemNotificationHandlers = {},
) {
  return slot.current().showNativeNotification(options, handlers)
}

export function removeDeliveredNativeNotification(id: string) {
  slot.current().removeDeliveredNativeNotification(id)
}
