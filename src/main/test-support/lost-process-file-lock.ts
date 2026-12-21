import { readFile, rm, writeFile } from 'node:fs/promises'
import type * as ProcessFileLock from '../adapters/mcp/process-file-lock'

/**
 * `process-file-lock` for a `vi.mock` factory, whose next `losses.count` locks are lost while
 * their operation runs, and the call rejects as lost. Another process took the lock and wrote the
 * target back as it read it before the operation, so the operation's change is gone; with
 * `losses.changeLands`, it took the lock without writing, so the change stays.
 */
export function withLostProcessFileLocks(
  actual: typeof ProcessFileLock,
  losses: { count: number; changeLands?: boolean },
) {
  const withProcessFileLock: typeof actual.withProcessFileLock = async (
    targetPath,
    operation,
    options,
  ) => {
    if (losses.count === 0) return actual.withProcessFileLock(targetPath, operation, options)
    losses.count -= 1
    let before: Buffer | undefined
    const result = await actual.withProcessFileLock(
      targetPath,
      async () => {
        before = await readFile(targetPath).catch(() => undefined)
        return operation()
      },
      options,
    )
    if (losses.changeLands !== true) {
      if (before === undefined) await rm(targetPath, { force: true })
      else await writeFile(targetPath, before)
    }
    throw new actual.ProcessFileLockLostError(
      targetPath,
      result,
      Object.assign(new Error('Unable to update lock within the stale threshold'), {
        code: 'ECOMPROMISED',
      }),
    )
  }
  const lost: typeof ProcessFileLock = { ...actual, withProcessFileLock }
  return lost
}
