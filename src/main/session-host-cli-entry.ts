import { appLifecycle } from './desktop-shell/app-lifecycle'
import { desktopWindows } from './desktop-shell/desktop-windows'
import { systemIntegration } from './desktop-shell/system-integration'
import { env, installLinuxSessionBusEnvironment } from './env'
import { flushErrorReporting, reportStartupFailure, startErrorReporting } from './error-reporting'
import { configureAppStoragePaths } from './session-data'
import {
  holdSessionHostQuit,
  runSessionHost,
  type SessionHostProcessShell,
} from './session-host-run'

export {
  hydrateSessionHostShellEnvironment,
  SESSION_HOST_QUIT_HOLD_MS,
  SESSION_HOST_QUIT_LOG_DRAIN_MS,
  UNADOPTABLE_HOST_SWEEP_INTERVAL_MS,
  watchUnadoptableSessionHostEndpoint,
} from './session-host-run'

/**
 * The Session Host in Electron's app (ADR 0084): Electron turns SIGTERM and SIGINT into an app
 * quit, which is held while the Host stops, and Sentry's Electron SDK reports its errors.
 */
const electronSessionHostShell: SessionHostProcessShell = {
  exit: (code) => appLifecycle.exit(code),
  onQuitSignal: (onQuit) =>
    appLifecycle.onBeforeQuit((event) => {
      event.preventDefault()
      onQuit()
    }),
  errorReporting: {
    start: () => void startErrorReporting('session-host'),
    reportStartupFailure: (error) => void reportStartupFailure(error, 'session-host'),
    flush: flushErrorReporting,
  },
}

/** Holds Electron's quit while `stop` runs; see `holdSessionHostQuit`. */
export function stopSessionHostOnQuit(stop: () => Promise<void> | void) {
  return holdSessionHostQuit(electronSessionHostShell, stop)
}

export function startSessionHostCliIfRequested(argv: readonly string[]) {
  if (argv[0] !== 'session-host-internal') return false
  // A detached Host owns no windows and must never register in the macOS Dock.
  if (process.platform === 'darwin') systemIntegration.setActivationPolicy('accessory')
  // It draws nothing either, so it skips the GPU process (A-F13).
  appLifecycle.disableHardwareAcceleration()
  // The Host inherits OPENWAGGLE_AUTOMATION from the app that started it, so it blocks native UI
  // (dialogs, the browser) the same way, for example a sign-in page an MCP server asks to open.
  desktopWindows.installWindowPolicy()
  configureAppStoragePaths(env.OPENWAGGLE_USER_DATA_DIR)
  // Before ready: Electron's secret store reaches the Linux session bus through this process's
  // environment, which no longer comes from a GUI that hydrated before launching the Host.
  installLinuxSessionBusEnvironment()
  void appLifecycle.whenReady().then(() => runSessionHost(electronSessionHostShell))
  return true
}
