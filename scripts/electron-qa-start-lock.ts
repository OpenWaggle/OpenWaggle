import path from 'node:path'
import { lockDirectory } from './support/directory-lock'

const QA_START_LOCK_PATH = ['node_modules', '.cache', 'openwaggle', 'qa-start'] as const
/** One start takes up to a build plus the CDP timeout; three may queue in one checkout. */
const QA_START_WAIT_ATTEMPTS = 600

/**
 * Takes the checkout's start lock and returns the function that releases it, once. `electron-vite
 * dev` empties and rebuilds the checkout's `out/` directory, so a second app starting from the
 * same checkout pulls those files out from under one that is still starting: its Electron exits
 * or never becomes ready. Launchers of one checkout therefore start one at a time. The lock is
 * held only until the app is ready, and apps in other checkouts are not held at all.
 */
export async function lockQaStart(projectPath: string) {
  const release = await lockDirectory(path.join(projectPath, ...QA_START_LOCK_PATH), {
    waitAttempts: QA_START_WAIT_ATTEMPTS,
    onWait: () =>
      console.info(
        '[electron-qa] waiting for another hidden QA app in this checkout to finish starting',
      ),
  })
  const state = { released: false }
  return async () => {
    if (state.released) return
    state.released = true
    await release()
  }
}
