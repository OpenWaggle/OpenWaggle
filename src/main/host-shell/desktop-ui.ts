import type { WorkspaceExternalEditorId } from '@shared/types/workspace-external-editor'
import type {
  SystemNotificationHandle,
  SystemNotificationHandlers,
  SystemNotificationRequest,
} from '../ports/desktop-shell/system-notifications'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/** A file to open in an external editor, at a line and column when given. */
export interface ExternalEditorOpenRequest {
  readonly editor: WorkspaceExternalEditorId
  readonly filePath: string
  readonly line?: number
  readonly column?: number
}

/**
 * The few things Host code asks the person's desktop to do: open a page, reveal a file, open a
 * file in an external editor, bring up the desktop app, post a notification. Each is a typed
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
  readonly showItemInFolder: (targetPath: string) => Promise<void>
  readonly openInExternalEditor: (request: ExternalEditorOpenRequest) => Promise<void>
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
 * What a Host on Node could not have the desktop app do (ADR 0090): reveal an item, open an
 * editor or the desktop app, or open a page. A page it could not open is in `url`, so the caller can hand the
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
    'showItemInFolder',
    'openInExternalEditor',
    'openDesktopApp',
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

export function openInExternalEditor(request: ExternalEditorOpenRequest) {
  return slot.current().openInExternalEditor(request)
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
