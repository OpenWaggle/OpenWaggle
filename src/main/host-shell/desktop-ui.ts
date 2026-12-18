import type {
  SystemNotificationHandle,
  SystemNotificationHandlers,
  SystemNotificationRequest,
} from '../ports/desktop-shell/system-notifications'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * The few things Host code asks the person's desktop to do: open a page, bring up the desktop
 * app, post or withdraw a notification. Revealing a file and opening one in an external editor are
 * the desktop window's own actions (`WorkspaceFileDesktopActions`), never the Host's. Each is a typed
 * request, never a command line. The desktop app binds `desktop-ui.ts`, with its automation
 * policy; the standalone Host binds `makeNodeHostDesktopUi`, which asks the
 * attached desktop app over the desktop relay, then prints a link or refuses (ADR 0090).
 */
export interface HostDesktopUiShape {
  /**
   * Resolves once the page opened. A Host on Node that could not have it opened rejects with
   * `HostDesktopUiUnavailableError` carrying the page, for the caller to hand to the person.
   */
  readonly openExternal: (url: string) => Promise<void>
  /** Brings up the desktop app, on the Session `link` names when there is one (ADR 0056). */
  readonly openDesktopApp: (link: string | null) => Promise<void>
  /** `null` when nothing was shown. */
  readonly showNativeNotification: (
    options: SystemNotificationRequest,
    handlers?: SystemNotificationHandlers,
  ) => SystemNotificationHandle | null
  readonly removeDeliveredNativeNotification: (id: string) => void
}

/**
 * What a Host on Node could not have the desktop app do (ADR 0090): bring up the desktop app or
 * open a page. A page it could not open is in `url`, so the caller can hand the
 * link to the person instead of reporting it as opened.
 */
export class HostDesktopUiUnavailableError extends Error {
  override readonly name = 'HostDesktopUiUnavailableError'
  /** The page that did not open; null for a refusal that was not about a page. */
  readonly url: string | null
  constructor(message: string, options: { readonly url?: string } = {}) {
    super(message)
    this.url = options.url ?? null
  }
}

const slot = hostShellSlot(
  'desktop UI',
  hasFunctions<HostDesktopUiShape>(
    'openExternal',
    'openDesktopApp',
    'showNativeNotification',
    'removeDeliveredNativeNotification',
  ),
)

export const bindHostDesktopUi = slot.bind

export function openExternal(url: string) {
  return slot.current().openExternal(url)
}

export function openDesktopApp(link: string | null) {
  return slot.current().openDesktopApp(link)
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
