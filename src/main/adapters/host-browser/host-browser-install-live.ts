import * as Effect from 'effect/Effect'
import * as Path from 'effect/Path'
import { childScriptRuntime } from '../../host-shell/child-runtime'
import { playwrightCoreCliPath } from '../platform/playwright-core-cli'
import { hostBrowserInstallerEnvironment } from './host-browser-environment'
import { makeHostBrowserInstall } from './host-browser-install'
import {
  HOST_BROWSER_BROWSERS_FOLDER,
  HOST_BROWSER_STAGING_FOLDER,
} from './host-browser-install-paths'
import { makePlaywrightBrowserInstaller } from './playwright-browser-installer'

/** The Host's browser download, in `root`: the folder the Host browser directory port names. */
export function makeHostBrowserInstallForHost(root: string) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const stagingPath = path.join(root, HOST_BROWSER_STAGING_FOLDER)
    const installer = yield* makePlaywrightBrowserInstaller({
      runtime: childScriptRuntime,
      cliPath: playwrightCoreCliPath(),
      browsersPath: path.join(root, HOST_BROWSER_BROWSERS_FOLDER),
      stagingPath,
      environment: hostBrowserInstallerEnvironment(),
    })
    return yield* makeHostBrowserInstall({ installer, stagingPath })
  })
}
