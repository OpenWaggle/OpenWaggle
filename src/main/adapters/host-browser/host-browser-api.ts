/**
 * What the main bundle calls of the Session Host's headless browser (host-browser-module-file.ts).
 * In a built app this is the emitted file's code, loaded on first use; anywhere else, such as in a
 * test, host-browser-module.ts imports it itself.
 */
import * as Effect from 'effect/Effect'
import type { SettingsServiceShape } from '../../services/settings-service'
import { makeHeadlessBrowserPreviewAutomationService } from './headless-browser-preview-automation-service'
import { makeHostBrowserInstallForHost } from './host-browser-install-live'
import {
  currentHostBrowserProcess,
  hostBrowserLaunchPrecondition,
  launchHostHeadlessBrowser,
} from './host-headless-browser-launch'

export { runBrowserCli } from './host-browser-cli'
export { makeVisualizationCheckEngine } from './visualization-check-engine'

/**
 * The Host's headless browser (ADR 0094), downloading into `root` on its first use. It lives in the
 * caller's scope: the download it starts outlives the browser action that started it.
 */
export function makeHostHeadlessBrowser(input: {
  readonly root: string
  readonly settings: SettingsServiceShape
}) {
  return Effect.gen(function* () {
    const install = yield* makeHostBrowserInstallForHost(input.root)
    return makeHeadlessBrowserPreviewAutomationService({
      install,
      settings: input.settings,
      canLaunch: Effect.suspend(() => hostBrowserLaunchPrecondition(currentHostBrowserProcess())),
      launch: (executablePath) =>
        launchHostHeadlessBrowser({ executablePath, host: currentHostBrowserProcess() }),
    })
  })
}
