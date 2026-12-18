import { isAllowedClientRequestUrl } from '@shared/schemas/session-host-machine-events'
import type { ClientRequestPurpose } from '@shared/types/session-host-event'
import { requestClientAction } from '../application/client-requests'
import { isAutomationMode } from '../desktop-automation-policy'
import { openExternal } from '../host-shell/desktop-ui'

/**
 * Opens a page the Session Host's work needs in the person's browser, such as an MCP sign-in
 * page. A connected desktop app opens it (ADR 0079). With none connected, as in a Scheduled task,
 * or for a page a client may not be asked to open (any page that is not https or http on
 * `127.0.0.1` or `localhost`, such as an MCP server's own plain http page), the Host's desktop UI
 * takes it: an Electron Host opens it, and a Host on Node asks the attached app over the desktop
 * relay or prints the link (ADR 0090). During non-disruptive automation the Host's own call is refused, as
 * before, so a Host-owned MCP sign-in still hands its link back instead of waiting for a browser.
 */
export async function openHostBrowserPage(url: string, purpose: ClientRequestPurpose) {
  if (
    !isAutomationMode() &&
    isAllowedClientRequestUrl(url) &&
    requestClientAction({ kind: 'open-url', url, purpose }) === 'sent'
  ) {
    return 'client' as const
  }
  await openExternal(url)
  return 'host' as const
}
