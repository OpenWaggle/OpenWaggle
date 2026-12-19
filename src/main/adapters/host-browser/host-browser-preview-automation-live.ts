import { Effect } from 'effect'
import { DesktopServiceBroker } from '../../ports/desktop-service-broker'
import { HostBrowserDirectory } from '../../ports/host-browser-directory'
import { SettingsService } from '../../services/settings-service'
import { makeRemoteBrowserPreviewAutomationService } from '../remote-browser-preview-automation-service'
import { makeRoutedBrowserPreviewAutomationService } from '../routed-browser-preview-automation-service'
import { type HostBrowserApi, makeLazyHostHeadlessBrowser } from './host-browser-module'

/**
 * The agent's browser tools in the Session Host (ADR 0092): the desktop app's browser tabs through
 * the reverse bridge while an app is connected and has the Session's Browser preview registered,
 * the Host's own headless browser otherwise, which
 * downloads into the Host browser folder and closes with the caller's scope. `load` replaces the
 * browser module in a test.
 */
export function makeHostBrowserPreviewAutomation(load?: () => Promise<HostBrowserApi>) {
  return Effect.gen(function* () {
    const broker = yield* DesktopServiceBroker
    const directory = yield* HostBrowserDirectory
    const headless = yield* makeLazyHostHeadlessBrowser({
      root: directory.root,
      settings: yield* SettingsService,
      ...(load === undefined ? {} : { load }),
    })
    yield* Effect.addFinalizer(() => headless.close)
    return makeRoutedBrowserPreviewAutomationService({
      desktopAttached: broker.desktopAttached,
      desktopHasSession: (scope) =>
        broker
          .execute({ service: 'browser', operation: 'inspectOwner', ownerKey: scope.sessionId })
          .pipe(
            Effect.map(
              (result) =>
                result.service === 'browser' &&
                result.operation === 'inspectOwner' &&
                result.value.registered,
            ),
          ),
      desktop: makeRemoteBrowserPreviewAutomationService(broker),
      headless: headless.service,
    })
  })
}
