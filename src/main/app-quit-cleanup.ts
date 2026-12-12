import { completeAppRuntimeShutdown } from './application/app-runtime-shutdown'
import { appLifecycle } from './desktop-shell/app-lifecycle'
import { showErrorBox } from './desktop-ui'
import { describeError } from './error-description'
import { createLogger } from './logger'

const logger = createLogger('app-quit-cleanup')

/** Keep the app alive until native cleanup and its ownership receipt can be confirmed. */
export function registerAppQuitCleanup(input: {
  readonly disposeAutoUpdater: () => void
  readonly persistActiveRuns: () => Promise<void>
  readonly cleanupTerminals: () => Promise<void>
  readonly disposeRuntime: () => Promise<void>
  /** The shutdown failed and the app stays open, so the quit is over. */
  readonly quitCancelled?: () => void
}) {
  let beforeQuitCleanupDone = false
  let beforeQuitCleanupInProgress = false
  appLifecycle.onBeforeQuit((e) => {
    input.disposeAutoUpdater()
    if (!beforeQuitCleanupDone) {
      e.preventDefault()
      if (beforeQuitCleanupInProgress) return
      beforeQuitCleanupInProgress = true
      let terminalsCleaned = false
      completeAppRuntimeShutdown({
        persistActiveRuns: input.persistActiveRuns,
        disposeRuntime: async () => {
          await input.cleanupTerminals()
          terminalsCleaned = true
          await input.disposeRuntime()
        },
      })
        .then(() => {
          beforeQuitCleanupDone = true
          appLifecycle.quit()
        })
        .catch((error: unknown) => {
          logger.error('App shutdown did not complete', describeError(error))
          if (terminalsCleaned) {
            beforeQuitCleanupDone = true
            appLifecycle.quit()
            return
          }
          beforeQuitCleanupInProgress = false
          input.quitCancelled?.()
          try {
            showErrorBox(
              'OpenWaggle could not quit safely',
              'Desktop cleanup or its confirmation did not finish. OpenWaggle stayed open so you can retry safely.',
            )
          } catch (dialogError) {
            logger.error('Could not show the desktop shutdown error', describeError(dialogError))
          }
        })
    }
  })
}
