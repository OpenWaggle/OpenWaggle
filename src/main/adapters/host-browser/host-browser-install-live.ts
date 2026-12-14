import { Effect } from 'effect'
import * as Path from 'effect/Path'
import { childScriptRuntime } from '../../desktop-shell/child-runtime'
import { getSafeChildEnv, readEnvironmentVariables } from '../../env'
import { HostBrowserDirectory } from '../../ports/host-browser-directory'
import { playwrightCoreCliPath } from '../platform/playwright-core-cli'
import { makeHostBrowserInstall } from './host-browser-install'
import {
  HOST_BROWSER_BROWSERS_FOLDER,
  HOST_BROWSER_STAGING_FOLDER,
} from './host-browser-install-paths'
import { makePlaywrightBrowserInstaller } from './playwright-browser-installer'

/**
 * What the installer child gets besides the safe base: the proxy a server reaches the internet
 * through, a download mirror Playwright documents (`PLAYWRIGHT_DOWNLOAD_HOST`), and on Windows the
 * folders Node needs. No other variable of the Host's environment reaches it.
 */
const INSTALLER_ENVIRONMENT_VARIABLES = [
  'HTTPS_PROXY',
  'https_proxy',
  'HTTP_PROXY',
  'http_proxy',
  'NO_PROXY',
  'no_proxy',
  'PLAYWRIGHT_DOWNLOAD_HOST',
  'PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST',
  'PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT',
  'SystemRoot',
  'USERPROFILE',
  'LOCALAPPDATA',
  'APPDATA',
] as const

export function hostBrowserInstallerEnvironment() {
  return { ...getSafeChildEnv(), ...readEnvironmentVariables(INSTALLER_ENVIRONMENT_VARIABLES) }
}

/** The Host's browser download, in the folder the Host browser directory port names. */
export const makeHostBrowserInstallForHost = Effect.gen(function* () {
  const path = yield* Path.Path
  const root = (yield* HostBrowserDirectory).root()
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
