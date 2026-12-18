/**
 * What a second desktop app instance does in an automated run when the single-instance lock is
 * denied: it writes the marker file the QA probe named, so the probe can tell a denied lock from a
 * crash, then quits after a grace period (scripts/qa/single-instance-lock-proof.ts).
 */
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import { appLifecycle } from './desktop-shell/app-lifecycle'
import { describeError } from './error-description'
import { createLogger } from './logger'
import { runPlatformEffect } from './platform/platform-services'

const FAILURE_EXIT_CODE = 1
const AUTOMATION_SECOND_INSTANCE_EXIT_GRACE_MS = 5_000
const AUTOMATION_SINGLE_INSTANCE_LOCK_DENIED_MARKER_SWITCH =
  'openwaggle-automation-single-instance-lock-denied-marker'
const AUTOMATION_SINGLE_INSTANCE_LOCK_DENIED_MARKER_CONTENT = 'single-instance-lock-denied\n'

const logger = createLogger('main/index')

export function quitAutomationSecondInstance() {
  const markerPath = appLifecycle.commandLine.getSwitchValue(
    AUTOMATION_SINGLE_INSTANCE_LOCK_DENIED_MARKER_SWITCH,
  )
  if (!markerPath) {
    logger.error('Automation second-instance probe omitted its lock-denied marker path')
    appLifecycle.exit(FAILURE_EXIT_CODE)
    return
  }
  void runPlatformEffect(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.writeFileString(markerPath, AUTOMATION_SINGLE_INSTANCE_LOCK_DENIED_MARKER_CONTENT, {
        flag: 'wx',
      })
    }),
  ).then(
    () => setTimeout(() => appLifecycle.quit(), AUTOMATION_SECOND_INSTANCE_EXIT_GRACE_MS),
    (error: unknown) => {
      logger.error('Automation second-instance lock-denied marker failed', describeError(error))
      appLifecycle.exit(FAILURE_EXIT_CODE)
    },
  )
}
