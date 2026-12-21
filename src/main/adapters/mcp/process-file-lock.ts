import * as Effect from 'effect/Effect'
import lockfile from 'proper-lockfile'
import { createLogger } from '../../logger'
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { withFileSystem } from '../../platform/platform-file-errors'
import { readProcessStartTime } from '../node-host/node-process-start-time'
import {
  dropLockHolderMark,
  forgetLockHolder,
  recordLockHolder,
  takeOverAbandonedLock,
} from './process-file-lock-holder'
import {
  removeLockIntent,
  sweepLeftIntents,
  touchLockIntent,
  writeLockIntent,
} from './process-file-lock-intent'
import { currentHolderPlace, type LockHolderJudge } from './process-file-lock-judge'

const LOCK_STALE_MS = 120_000
const LOCK_UPDATE_MS = 30_000
const LOCK_RETRIES = 10
const LOCK_RETRY_FACTOR = 1.4
const LOCK_RETRY_MIN_TIMEOUT_MS = 20
const LOCK_RETRY_MAX_TIMEOUT_MS = 300

/**
 * How long a call waits after its `attempt`th contended try, `random` in [0, 1): the backoff
 * proper-lockfile's own retries used (the `retry` package's, randomized), capped after the random
 * factor as it was, so no wait between tries is longer than `LOCK_RETRY_MAX_TIMEOUT_MS`.
 */
export function lockRetryDelayMs(attempt: number, random: number) {
  const randomized = (1 + random) * LOCK_RETRY_MIN_TIMEOUT_MS * LOCK_RETRY_FACTOR ** attempt
  return Math.min(LOCK_RETRY_MAX_TIMEOUT_MS, Math.round(randomized))
}

interface ProcessFileLockOptions {
  readonly waitUntilAvailable?: boolean
  /** With `waitUntilAvailable`, how long to wait before failing; unbounded when omitted. */
  readonly maxWaitMs?: number
}

const logger = createLogger('process-file-lock')

const waitQueues = new Map<string, Promise<void>>()

/** `process.kill(pid, 0)` answers whether the process exists; EPERM means it does, as another user's. */
function isProcessAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

/** How this process judges another lock holder (`process-file-lock-holder.ts`). */
const holderJudge: LockHolderJudge = {
  pid: process.pid,
  place: currentHolderPlace(process.platform),
  isProcessAlive,
  processStartedAt: (pid) =>
    readProcessStartTime({ platform: process.platform, pid, now: Date.now }),
}

async function withLocalWaitQueue<T>(targetPath: string, operation: () => Promise<T>) {
  const previous = waitQueues.get(targetPath) ?? Promise.resolve()
  let releaseTurn = () => {}
  const turn = new Promise<void>((resolve) => {
    releaseTurn = resolve
  })
  const queued = previous.then(() => turn)
  waitQueues.set(targetPath, queued)
  await previous
  try {
    return await operation()
  } finally {
    releaseTurn()
    if (waitQueues.get(targetPath) === queued) waitQueues.delete(targetPath)
  }
}

async function runWithProcessFileLock<T>(
  targetPath: string,
  operation: () => Promise<T>,
  waitUntilAvailable: boolean,
  maxWaitMs: number | undefined,
) {
  await withFileSystem((fs) =>
    fs.makeDirectory(platformPath().dirname(targetPath), { recursive: true }),
  )
  // proper-lockfile's default throws from a timer callback: an uncaught error that ends the process.
  let compromised = false
  let lostBecause: Error | undefined
  const lockOptions = {
    realpath: false,
    stale: LOCK_STALE_MS,
    update: LOCK_UPDATE_MS,
    onCompromised: (error: Error) => {
      compromised = true
      lostBecause = error
      logger.warn('A file lock was lost while its operation ran; the operation goes on unlocked', {
        targetPath,
        error: error.message,
      })
    },
  } as const
  // Written before the lock folder can be made, so a holder killed before its record is judged.
  const intent = await runPlatformEffect(writeLockIntent(targetPath, holderJudge))
  const touchIntent = () => runPlatformEffect(touchLockIntent(targetPath, intent))
  const acquireOnce = () => lockfile.lock(targetPath, lockOptions)
  // Records already judged live, so a long wait reads each holder's start time once.
  const knownLive = new Set<string>()
  /** After contention: takes the lock over at once when its holder is gone. */
  const afterContention = async (error: unknown) => {
    if (!isLockContention(error)) throw error
    const takenOver = await runPlatformEffect(
      takeOverAbandonedLock(targetPath, holderJudge, knownLive, Date.now, intent),
    )
    if (!takenOver) throw error
    await touchIntent()
    return acquireOnce()
  }
  // Each try dates the intent first, so the folder a try makes is born in its intent's window.
  const acquireJudged = () => touchIntent().then(acquireOnce).catch(afterContention)
  const deadline = maxWaitMs === undefined ? undefined : Date.now() + maxWaitMs
  const acquireFrom = (attempt: number): Effect.Effect<() => Promise<void>, unknown> =>
    Effect.tryPromise({ try: acquireJudged, catch: (error) => error }).pipe(
      Effect.catch((error) => {
        if (!isLockContention(error)) return Effect.fail(error)
        // Without a wait, the lock is still another's after LOCK_RETRIES more tries.
        if (!waitUntilAvailable && attempt >= LOCK_RETRIES) return Effect.fail(error)
        // A live holder keeps its lock fresh, so contention alone would wait forever.
        if (deadline !== undefined && Date.now() >= deadline) {
          return Effect.fail(new ProcessFileLockTimeoutError(targetPath, error))
        }
        return Effect.andThen(
          Effect.sleep(lockRetryDelayMs(attempt, Math.random())),
          Effect.suspend(() => acquireFrom(attempt + 1)),
        )
      }),
    )
  const removeIntent = () => runPlatformEffect(removeLockIntent(targetPath, intent))
  let release: () => Promise<void>
  try {
    release = await Effect.runPromise(acquireFrom(0))
  } catch (error) {
    await removeIntent()
    throw error
  }
  await runPlatformEffect(recordLockHolder(targetPath, holderJudge))
  await runPlatformEffect(sweepLeftIntents(targetPath, holderJudge))
  let result: T
  try {
    result = await operation()
  } finally {
    try {
      // A lost lock may be another process's now, with its record: neither is this one's to
      // remove. The refresh that finds it lost can land at any await here, so a release it beat is
      // not an error either; `forgetLockHolder` removes a record only while it carries this
      // holding's token.
      if (!compromised) await runPlatformEffect(forgetLockHolder(targetPath))
      if (compromised) {
        dropLockHolderMark(targetPath)
      } else {
        await release().catch((error: unknown) => {
          if (!compromised) throw error
        })
      }
    } finally {
      // Kept while the lock is held: a record a contender cannot match to the folder (no birth
      // time, or one read differently) leaves this live intent to keep the lock held.
      await removeIntent()
    }
  }
  // Another process may have changed the target meanwhile: what the operation did may be lost.
  if (compromised) throw new ProcessFileLockLostError(targetPath, result, lostBecause)
  return result
}

/**
 * The lock was lost while the operation ran, which then finished without it: another process may
 * have changed the target meanwhile, over this change or under it. `result` is what the operation
 * returned.
 */
export class ProcessFileLockLostError extends Error {
  readonly result: unknown

  constructor(targetPath: string, result: unknown, cause: unknown) {
    super(
      `The lock on ${targetPath} was lost while it was being changed, so another process may have changed it too.`,
      { cause },
    )
    this.name = 'ProcessFileLockLostError'
    this.result = result
  }
}

/**
 * Runs `run`, a `withProcessFileLock` whose operation reads what it changes under the lock, and
 * once more when the lock was lost while it ran, so the change is made again over what another
 * process wrote. A second loss rejects. `merge` makes one result of the lost run's and the retry's.
 */
export async function retryOnceWhenProcessFileLockLost<T>(
  run: () => Promise<T>,
  merge: (lost: unknown, retried: T) => T = (_lost, retried) => retried,
) {
  try {
    return await run()
  } catch (error) {
    if (!(error instanceof ProcessFileLockLostError)) throw error
    logger.warn('Making a change again, as its file lock was lost while it was made', {
      error: error.message,
    })
    return merge(error.result, await run())
  }
}

/** Another process kept the lock past the wait. */
export class ProcessFileLockTimeoutError extends Error {
  constructor(targetPath: string, cause: unknown) {
    super(`${targetPath} is still held by another process.`, { cause })
    this.name = 'ProcessFileLockTimeoutError'
  }
}

function isLockContention(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ELOCKED'
}

/**
 * Serializes a filesystem transaction across the desktop app and MCP CLI.
 * The target does not have to exist yet; proper-lockfile owns a sibling lock
 * directory and refreshes it while the transaction is running. The holder's process id is
 * recorded beside it, and each contender writes its intent before it tries, so a lock whose holder
 * is gone, even one killed before it wrote its record, is taken over at once rather than after
 * `LOCK_STALE_MS`, its age rule, which still applies to a holder that is alive or that cannot be
 * judged (`process-file-lock-holder.ts`, `process-file-lock-intent.ts`). A lock found compromised while the operation runs (its
 * folder removed, or its mtime changed by another process) is logged, and the operation finishes
 * without taking the lock again or releasing a lock that may be another holder's; then the call
 * rejects with {@link ProcessFileLockLostError}, which carries the operation's result, so the
 * caller can make its change again ({@link retryOnceWhenProcessFileLockLost}) or report it.
 */
export async function withProcessFileLock<T>(
  targetPath: string,
  operation: () => Promise<T>,
  options: ProcessFileLockOptions = {},
) {
  const waitUntilAvailable = options.waitUntilAvailable ?? false
  const run = () =>
    runWithProcessFileLock(targetPath, operation, waitUntilAvailable, options.maxWaitMs)
  return waitUntilAvailable ? withLocalWaitQueue(targetPath, run) : run()
}
