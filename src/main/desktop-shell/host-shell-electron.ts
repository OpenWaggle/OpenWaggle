/**
 * Binds the Host shell (`src/main/host-shell/`) to the desktop shell's Electron adapters, so code
 * the Session Host shares with the desktop app answers in the window, the CLI and an Electron-run
 * Host as it did before the Host shell existed (ADR 0090). `index.ts` imports it first, before any
 * module that reads a slot; the standalone Host binds Node adapters in `host-main.ts` instead.
 */
import * as desktopUi from '../desktop-ui'
import { bindHostAppLifecycle } from '../host-shell/app-lifecycle'
import { bindHostAppPaths } from '../host-shell/app-paths'
import { bindHostChildScriptRuntime } from '../host-shell/child-runtime'
import { bindHostDesktopUi } from '../host-shell/desktop-ui'
import { bindHostErrorReporterSdk } from '../host-shell/error-reporter-sdk'
import { bindHostInstanceLock } from '../host-shell/instance-lock'
import { bindHostNetworkFetch } from '../host-shell/network-fetch'
import { bindHostOsShell } from '../host-shell/os-shell'
import { appLifecycle } from './app-lifecycle'
import { appPaths } from './app-paths'
import { childScriptRuntime } from './child-runtime'
import { networkFetch } from './network-fetch'
import { osShell } from './os-shell'
import { systemIntegration } from './system-integration'

export function bindHostShellToElectron() {
  bindHostAppPaths(appPaths)
  bindHostAppLifecycle(appLifecycle)
  bindHostOsShell(osShell)
  bindHostErrorReporterSdk({
    start: async (input) =>
      (
        await import('../adapters/electron/error-reporting/sentry-main-error-reporter')
      ).startSentryMainErrorReporter(input),
  })
  bindHostChildScriptRuntime(childScriptRuntime)
  bindHostNetworkFetch(networkFetch)
  bindHostInstanceLock({
    hasSingleInstanceLock: () => systemIntegration.hasSingleInstanceLock(),
    requestSingleInstanceLock: () => systemIntegration.requestSingleInstanceLock(),
    releaseSingleInstanceLock: () => systemIntegration.releaseSingleInstanceLock(),
  })
  bindHostDesktopUi({
    openExternal: desktopUi.openExternal,
    showItemInFolder: (targetPath) => {
      desktopUi.showItemInFolder(targetPath)
      return Promise.resolve()
    },
    openInExternalEditor: desktopUi.openInExternalEditor,
    openDesktopApp: desktopUi.openDesktopApp,
    showNativeNotification: desktopUi.showNativeNotification,
    removeDeliveredNativeNotification: desktopUi.removeDeliveredNativeNotification,
  })
}

bindHostShellToElectron()
