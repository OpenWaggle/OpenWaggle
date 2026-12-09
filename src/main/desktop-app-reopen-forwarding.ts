import { appLifecycle } from './desktop-shell/app-lifecycle'
import { systemIntegration } from './desktop-shell/system-integration'
import { isAutomationMode, launchExternalApplication } from './desktop-ui'
import { describeError } from './error-description'
import { createLogger } from './logger'
import type { Unsubscribe } from './ports/desktop-shell/shell-events'
import type { SystemIntegrationShape } from './ports/desktop-shell/system-integration'
import { desktopAppOpenArguments } from './session-link-forwarding'

const logger = createLogger('desktop-app-reopen-forwarding')

export interface DesktopAppReopenHost extends Pick<SystemIntegrationShape, 'setActivationPolicy'> {
  readonly isPackaged: boolean
  readonly onActivate: (listener: () => void) => Unsubscribe
}

/**
 * macOS counts the detached Session Host and every `openwaggle` command as running instances of
 * the app, because they run its executable. Once the desktop app quits, a click on its Dock icon
 * or `open -a OpenWaggle` reopens one of them instead of starting the app: macOS turns that
 * windowless process into a foreground app, and nothing opens until it is force quit. Such a
 * process stays out of the Dock and starts the desktop app, which opens its window or, when one
 * is already running, hands over to it through the single-instance lock.
 */
export function forwardDesktopAppReopen(input: {
  readonly host: DesktopAppReopenHost
  readonly automation: boolean
  readonly launchDesktopApp: () => void
  readonly platform?: NodeJS.Platform
}) {
  if ((input.platform ?? process.platform) !== 'darwin') return
  // A source checkout runs the Electron app, which `open` would start without OpenWaggle in it.
  if (!input.host.isPackaged || input.automation) return
  input.host.onActivate(() => {
    input.host.setActivationPolicy('accessory')
    input.launchDesktopApp()
  })
}

/** In the Session Host and `openwaggle` commands, hand a reopen of the app to the desktop app. */
export function forwardDesktopAppReopenFromBackgroundProcess() {
  forwardDesktopAppReopen({
    host: {
      isPackaged: appLifecycle.isPackaged(),
      onActivate: appLifecycle.onActivate,
      setActivationPolicy: systemIntegration.setActivationPolicy,
    },
    automation: isAutomationMode(),
    launchDesktopApp: () => {
      void launchExternalApplication('open', desktopAppOpenArguments(process.execPath)).catch(
        (error: unknown) => {
          logger.warn('Could not start the desktop app for a reopen', describeError(error))
        },
      )
    },
  })
}
