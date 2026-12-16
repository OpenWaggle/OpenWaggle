import fs from 'node:fs/promises'
import lockfile from 'proper-lockfile'

const LOCK_RETRY_INTERVAL_MS = 1_000
const LOCK_STALE_MS = 60_000
const LOCK_UPDATE_MS = 15_000

interface DirectoryLockOptions {
  /** How many times a waiter retries, one retry interval apart, before it gives up. */
  readonly waitAttempts: number
  /** Called once, when another process holds the lock and this one starts to wait. */
  readonly onWait: () => void
  readonly retryIntervalMs?: number
}

function isLocked(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ELOCKED'
}

/**
 * Takes a lock on a directory that every process on the machine honours, creating the directory
 * first, and returns the function that releases it. A second caller waits. A holder that died
 * stops refreshing the lock, and a waiter takes it over after a minute.
 */
export async function lockDirectory(directory: string, options: DirectoryLockOptions) {
  await fs.mkdir(directory, { recursive: true })
  const retryIntervalMs = options.retryIntervalMs ?? LOCK_RETRY_INTERVAL_MS
  const lock = (retries: number) =>
    lockfile.lock(directory, {
      realpath: false,
      stale: LOCK_STALE_MS,
      update: LOCK_UPDATE_MS,
      retries: { retries, factor: 1, minTimeout: retryIntervalMs, maxTimeout: retryIntervalMs },
    })
  return lock(0).catch((error: unknown) => {
    if (!isLocked(error)) throw error
    options.onWait()
    return lock(options.waitAttempts)
  })
}

/** Runs `operation` while holding the lock on `directory`, and releases it however it ends. */
export async function withDirectoryLock<T>(
  directory: string,
  operation: () => Promise<T>,
  options: DirectoryLockOptions,
) {
  const release = await lockDirectory(directory, options)
  try {
    return await operation()
  } finally {
    await release()
  }
}
