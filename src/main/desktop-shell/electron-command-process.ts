import { isDesktopAppRunning } from '../desktop-instance-probe'
import { env } from '../env'
import type { CommandProcessShape } from '../host-shell/command-process'
import { configureAppStoragePaths } from '../session-data'
import { appLifecycle } from './app-lifecycle'
import { systemIntegration } from './system-integration'

/** The process an `openwaggle` command runs in when the desktop app's binary runs it. */
export const electronCommandProcess: CommandProcessShape = {
  ready: () => {
    // Before Electron is ready, and so at once: Chromium opens the profile as it gets ready.
    try {
      configureAppStoragePaths(env.OPENWAGGLE_USER_DATA_DIR)
    } catch (error) {
      return Promise.reject(error)
    }
    return appLifecycle.whenReady()
  },
  exit: (code) => appLifecycle.exit(code),
  // Electron turns SIGINT, SIGTERM and SIGHUP into a quit.
  onQuitRequest: (listener) => appLifecycle.onBeforeQuit(listener),
  desktopAppRunning: () => Promise.resolve(isDesktopAppRunning(systemIntegration)),
}
