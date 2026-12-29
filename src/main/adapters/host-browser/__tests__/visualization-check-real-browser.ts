import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { Effect, Exit } from 'effect'
import * as Scope from 'effect/Scope'
import type { SettingsServiceShape } from '../../../services/settings-service'
import { playwrightCoreCliPath } from '../../platform/playwright-core-cli'
import { makeHeadlessBrowserPreviewAutomationService } from '../headless-browser-preview-automation-service'
import { hostBrowserInstallerEnvironment } from '../host-browser-environment'
import { makeHostBrowserInstall } from '../host-browser-install'
import {
  currentHostBrowserProcess,
  hostBrowserLaunchPrecondition,
  launchHostHeadlessBrowser,
} from '../host-headless-browser-launch'
import { hostBrowserAppArmorProfilePath, USERNS_RESTRICTION_PATH } from '../host-browser-setup-plan'
import { makePlaywrightBrowserInstaller } from '../playwright-browser-installer'
import type { VisualizationCheckBrowserLease } from '../visualization-check-browser-lease'

/**
 * The real Host headless browser for integration tests, obtained the way the Host obtains it: the
 * install downloads Chrome Headless Shell once into a cache the next run reuses (`node_modules/.cache`),
 * and the pool launches it. The first lease answers `installing` while the download runs, exactly
 * as a check does; this waits for it to become `ready`.
 */
const BROWSER_CACHE = path.resolve('node_modules/.cache/openwaggle/host-browser-test')
export const REAL_BROWSER_DOWNLOAD_TIMEOUT_MS = 10 * 60_000
const POLL_MS = 500

/**
 * Chrome's sandbox as the Host runs it, unless this machine cannot run it: a root account (a CI
 * container) or Ubuntu 23.10's user namespace restriction without the profile
 * `openwaggle browser setup` loads. Then the test turns it off, as the documented variable does.
 */
function testHost() {
  const host = currentHostBrowserProcess()
  const restricted =
    existsSync(USERNS_RESTRICTION_PATH) &&
    readFileSync(USERNS_RESTRICTION_PATH, 'utf8').trim() === '1' &&
    host.userId !== undefined &&
    !existsSync(hostBrowserAppArmorProfilePath(host.userId, path.join(BROWSER_CACHE, 'browsers')))
  return host.userId === 0 || restricted ? { ...host, sandboxSetting: '0' } : host
}

const settings = fromPartial<SettingsServiceShape>({
  get: () => Effect.succeed({ ...DEFAULT_SETTINGS, enableAgentBrowserAccess: true }),
})

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

export async function startRealHostBrowser() {
  const hostScope = await Effect.runPromise(Scope.make())
  const stagingPath = path.join(BROWSER_CACHE, 'downloads')
  const made = await Effect.runPromise(
    Effect.gen(function* () {
      const installer = yield* makePlaywrightBrowserInstaller({
        runtime: { executable: () => process.execPath, environment: (environment) => environment },
        cliPath: playwrightCoreCliPath(),
        browsersPath: path.join(BROWSER_CACHE, 'browsers'),
        stagingPath,
        environment: hostBrowserInstallerEnvironment(),
      })
      const install = yield* makeHostBrowserInstall({ installer, stagingPath })
      return makeHeadlessBrowserPreviewAutomationService({
        install,
        settings,
        canLaunch: hostBrowserLaunchPrecondition(testHost()),
        launch: (executablePath) => launchHostHeadlessBrowser({ executablePath, host: testHost() }),
      })
    }).pipe(Scope.provide(hostScope), Effect.provide(NodeServices.layer)),
  )
  /** The browser's lease now, waiting through the download the first lease starts. */
  const readyLease = async () => {
    const deadline = Date.now() + REAL_BROWSER_DOWNLOAD_TIMEOUT_MS
    let lease: VisualizationCheckBrowserLease = await made.acquireVisualizationBrowser()
    while (lease.state === 'installing' && Date.now() < deadline) {
      await wait(POLL_MS)
      lease = await made.acquireVisualizationBrowser()
    }
    return lease
  }
  return {
    acquireBrowser: () => made.acquireVisualizationBrowser(),
    readyLease,
    close: async () => {
      await Effect.runPromise(made.close())
      await Effect.runPromise(Scope.close(hostScope, Exit.void))
    },
  }
}
