import { Effect } from 'effect'
import { DesktopServiceBroker } from '../../ports/desktop-service-broker'
import { HostBrowserDirectory } from '../../ports/host-browser-directory'
import { HostHeadlessBrowser } from '../../ports/host-headless-browser'
import { SettingsService } from '../../services/settings-service'
import { makeRemoteBrowserPreviewAutomationService } from '../remote-browser-preview-automation-service'
import { makeRoutedBrowserPreviewAutomationService } from '../routed-browser-preview-automation-service'
import { type HostBrowserApi, makeLazyHostHeadlessBrowser } from './host-browser-module'

/**
 * The Host's headless browser, built once and closed with the scope it is built in: it downloads
 * into the Host browser folder (ADR 0094). `load` replaces the browser module in a test.
 */
export function makeHostHeadlessBrowserService(load?: () => Promise<HostBrowserApi>) {
  return Effect.gen(function* () {
    const directory = yield* HostBrowserDirectory
    const headless = yield* makeLazyHostHeadlessBrowser({
      root: directory.root,
      settings: yield* SettingsService,
      ...(load === undefined ? {} : { load }),
    })
    yield* Effect.addFinalizer(() => headless.close)
    return HostHeadlessBrowser.of({
      service: headless.service,
      checkVisualization: headless.checkVisualization,
    })
  })
}

/**
 * The agent's browser tools in the Session Host (ADR 0094): the desktop app's browser tabs
 * through the reverse bridge while an app is connected and has the Session's Browser preview
 * registered, the Host's own headless browser otherwise.
 */
export function makeHostBrowserPreviewAutomation() {
  return Effect.gen(function* () {
    const broker = yield* DesktopServiceBroker
    const headless = yield* HostHeadlessBrowser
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
