import { onTestFinished } from 'vitest'
import { withProcessFileLock } from '../adapters/mcp/process-file-lock'

/**
 * Holds the lock on `targetPath` as another Host would, until `release` or the end of the test.
 * `held` resolves once the lock is taken, however long that takes, and rejects with the error
 * when it cannot be. The holding's outcome is handled as soon as it starts: a lock error, such as
 * contention left by an earlier test, fails this test when it ends, and cannot escape as an
 * unhandled rejection while a failed assert leaves the test before its `release`.
 */
export function holdProcessFileLock(targetPath: string) {
  const taken = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  const outcome = withProcessFileLock(targetPath, () => {
    taken.resolve()
    return released.promise
  }).then(
    () => undefined,
    (error: unknown) => {
      taken.reject(error)
      return { error }
    },
  )
  // Handled here too: a test that is not waiting on `held` hears of the error at its end.
  taken.promise.catch(() => undefined)
  const release = async () => {
    released.resolve()
    const failed = await outcome
    if (failed !== undefined) throw failed.error
  }
  onTestFinished(release)
  return { held: taken.promise, release }
}
