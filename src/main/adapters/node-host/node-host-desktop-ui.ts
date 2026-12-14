import type { HostDesktopUiShape } from '../../host-shell/desktop-ui'
import { createLogger } from '../../logger'

const logger = createLogger('session-host/desktop-ui')

/** What a Host outside the desktop shell refuses: the client reveals and opens (ADR 0084). */
export class HostDesktopUiUnavailableError extends Error {
  override readonly name = 'HostDesktopUiUnavailableError'
}

/**
 * The desktop UI of a Host with no desktop shell. A page the Host's work needs, such as an MCP
 * sign-in, is printed (to the Host log and its standard error) for the person to open, since a
 * connected desktop app opens it before this is reached (`openHostBrowserPage`). Revealing a file
 * or starting an application is the client's work, so the Host refuses it, and it posts no
 * notification: the desktop app posts its own (ADR 0062), and a server shows nothing.
 */
export function makeNodeHostDesktopUi(input: {
  readonly writeStandardError: (text: string) => void
}) {
  const desktopUi: HostDesktopUiShape = {
    openExternal: (url) => {
      logger.info('Open this link to continue', { url })
      input.writeStandardError(`Open this link to continue: ${url}\n`)
      return Promise.resolve()
    },
    showItemInFolder: () => {
      throw new HostDesktopUiUnavailableError(
        'The Session Host cannot show a file in a folder; the desktop app does that.',
      )
    },
    launchExternalApplication: (command) =>
      Promise.reject(
        new HostDesktopUiUnavailableError(
          `The Session Host does not start applications (${command}); the desktop app does that.`,
        ),
      ),
    showNativeNotification: () => null,
    removeDeliveredNativeNotification: () => undefined,
  }
  return desktopUi
}
