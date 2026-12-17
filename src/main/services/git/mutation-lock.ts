import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import {
  GIT_LEFT_LOCK_RETRIES,
  GIT_LEFT_LOCK_RETRY_MS,
  isGitHostDraining,
} from './git-mutation-bounds'
import {
  acquireGitMutationFileLock,
  GitMutationLockBusyError,
  type GitMutationLockEvent,
  removeOwnLockFile,
} from './mutation-lock-file'
import { failureOf } from './mutation-lock-file-system'
import { resolveGitMutationScope } from './mutation-lock-scope'

const logger = createLogger('git-mutation-lock')

const mutationLocks = new Map<string, Promise<void>>()
const networkLocks = new Map<string, Promise<void>>()

type LeftLockFile = Extract<GitMutationLockEvent, { readonly kind: 'not-released' }>

/** The lock files a release left that are still tried for: each file, as it was left, once. */
const leftLockFiles = new Set<string>()
const leftLockId = (left: LeftLockFile) => `${left.lock}\n${left.content}`

/**
 * Tries again, later, for a lock file that a release could not remove. While the file is there
 * another OpenWaggle process waits its whole limit for it at every mutation, and this process
 * would take it away only at its next mutation in that repository, which may never come. The
 * timer does not keep the process running.
 */
function tryForLeftLockLater(key: string, left: LeftLockFile, triesLeft: number) {
  const timer = setTimeout(() => void tryForLeftLock(key, left, triesLeft), GIT_LEFT_LOCK_RETRY_MS)
  timer.unref()
}

const HOST_STOPPING = 'host-stopping'

/** One later try: null once the file is gone, else why it is not, or that the Host stops. */
async function removeLeftLock(key: string, left: LeftLockFile) {
  // A Host that stops leaves the file: once its process has ended, any process takes it over.
  if (isGitHostDraining()) return HOST_STOPPING
  // In this process's own turn for the repository: a mutation of it that runs now holds a file
  // that says the same, and that one is not left over.
  const release = await acquireLockKey(mutationLocks, key, null)
  try {
    // The turn was waited for behind such a mutation, for as long as that ran.
    return isGitHostDraining() ? HOST_STOPPING : await removeOwnLockFile(left.lock, left.content)
  } catch (error) {
    // Nothing waits for this try, so what it throws is one more failed try, and the turn is
    // given back whatever happens: every later mutation of the repository waits for it.
    return failureOf(error)
  } finally {
    await release()
  }
}

async function tryForLeftLock(key: string, left: LeftLockFile, triesLeft: number) {
  const failure = await removeLeftLock(key, left)
  if (failure !== null && failure !== HOST_STOPPING && triesLeft > 1) {
    tryForLeftLockLater(key, left, triesLeft - 1)
    return
  }
  leftLockFiles.delete(leftLockId(left))
  if (failure === HOST_STOPPING) return
  if (failure === null) {
    logger.info('A Git mutation lock file that a release left is gone', { lock: left.lock })
    return
  }
  logger.warn('Gave up on a Git mutation lock file that cannot be removed', {
    lock: left.lock,
    ...failure,
  })
}

/**
 * What the lock between processes did that no refusal tells the person: for the Host's log. A
 * lock file that a release left in the repository whose lock is `key` is tried for again.
 */
function noteLockEvent(key: string, event: GitMutationLockEvent) {
  if (event.kind === 'taken-over') {
    logger.warn('Took over a Git mutation lock that its process left behind', { ...event })
    return
  }
  if (event.kind === 'not-locked') {
    logger.warn('Ran a Git mutation without the lock between OpenWaggle processes', { ...event })
    return
  }
  logger.warn('Left a Git mutation lock file that could not be removed', { ...event })
  if (leftLockFiles.has(leftLockId(event))) return
  leftLockFiles.add(leftLockId(event))
  tryForLeftLockLater(key, event, GIT_LEFT_LOCK_RETRIES)
}

type Release = () => Promise<void>

/**
 * Takes this process's lock for `key`, and then, for a mutation, the repository's lock file, so
 * the mutation is alone among the processes too. They are given back in the reverse order.
 */
async function acquireLockKey(
  locks: Map<string, Promise<void>>,
  key: string,
  acrossProcesses: GitMutationLockWait | null,
) {
  const previous = locks.get(key) ?? Promise.resolve()
  let releaseLock: (() => void) | undefined
  const next = new Promise<void>((resolve) => {
    releaseLock = resolve
  })
  locks.set(key, next)
  await previous
  const releaseHere = () => {
    releaseLock?.()
    if (locks.get(key) === next) locks.delete(key)
  }
  if (acrossProcesses === null) return async () => releaseHere()
  try {
    const releaseFile = await acquireGitMutationFileLock(key, acrossProcesses.waitLimitMs, {
      isHostStopping: isGitHostDraining,
      report: (event) => noteLockEvent(key, event),
    })
    const release: Release = async () => {
      await releaseFile().finally(releaseHere)
    }
    return release
  } catch (error) {
    releaseHere()
    throw error
  }
}

async function releaseAll(releases: readonly Release[]) {
  for (const release of releases.toReversed()) await release()
}

async function acquireLocks(
  locks: Map<string, Promise<void>>,
  workingPaths: readonly string[],
  acrossProcesses: GitMutationLockWait | null,
) {
  const scopes = await Promise.all(
    workingPaths.map((workingPath) => resolveGitMutationScope(workingPath, acrossProcesses)),
  )
  const keys = [...new Set(scopes.map((scope) => scope.key))].sort()
  // Only a repository has a lock file between processes.
  const repositories = new Set(scopes.filter((scope) => scope.isRepository).map(({ key }) => key))
  const releases: Release[] = []

  try {
    for (const key of keys) {
      const acrossThese = repositories.has(key) ? acrossProcesses : null
      releases.push(await acquireLockKey(locks, key, acrossThese))
    }
  } catch (error) {
    await releaseAll(releases)
    throw error
  }

  return () => releaseAll(releases)
}

/** What a mutation says about its lock. */
export interface GitMutationLockWait {
  /**
   * How long the mutation waits for one another OpenWaggle process runs in the repository: its
   * own bound, one of the wait limits of `git-mutation-bounds.ts`. Mutations of this process are
   * waited for as long as they take.
   */
  readonly waitLimitMs: number
}

/**
 * Serialize promise-based mutations of the same repository, in this process and among the
 * OpenWaggle processes that have it open.
 */
export async function runWithGitMutationLock<T>(
  workingPath: string,
  operation: () => Promise<T>,
  wait: GitMutationLockWait,
) {
  const release = await acquireLocks(mutationLocks, [workingPath], wait)
  try {
    return await operation()
  } finally {
    await release()
  }
}

/** Serialize a mutation spanning multiple canonical checkouts without lock-order deadlocks. */
export async function runWithGitMutationLocks<T>(
  workingPaths: readonly string[],
  operation: () => Promise<T>,
  wait: GitMutationLockWait,
) {
  const release = await acquireLocks(mutationLocks, workingPaths, wait)
  try {
    return await operation()
  } finally {
    await release()
  }
}

/**
 * Serialize remote-ref/network operations without blocking local index, commit, or branch work.
 *
 * Background status fetches can stall for the full network timeout. Sharing the mutation lock made
 * a local Commit appear frozen behind that fetch even though Git safely uses independent ref/index
 * locks for those operations. Push and pull use this scope too, so app-initiated network writes stay
 * ordered while local work remains responsive.
 */
export async function runWithGitNetworkLock<T>(workingPath: string, operation: () => Promise<T>) {
  const release = await acquireLocks(networkLocks, [workingPath], null)
  try {
    return await operation()
  } finally {
    await release()
  }
}

/** What an Effect-based mutation says about its lock. */
export interface GitMutationLockUse<Refusal> extends GitMutationLockWait {
  /**
   * The mutation's ordinary refusal, for when another OpenWaggle process kept the repository's
   * lock for as long as this one may wait. `sentence` names that process and is what the person
   * reads.
   */
  readonly refused: (sentence: string) => Refusal
}

/** The refusal of a mutation that answers `{ ok: false, code, message }`, as most do. */
export function refusedGitMutation(sentence: string) {
  return { ok: false, code: 'unknown', message: sentence } as const
}

/** The lock's own refusal as a value; anything else that went wrong is still thrown. */
function busyOrThrow(error: unknown) {
  if (error instanceof GitMutationLockBusyError) return error
  throw error
}

/**
 * Serialize Effect-based mutations of the same checkout. A lock another process keeps past the
 * wait is answered as the mutation's own refusal, never as a failure or a defect: the client that
 * asked shows it as it shows any other.
 */
export function withGitMutationLock<A, E, R, Refusal>(
  workingPath: string,
  effect: Effect.Effect<A, E, R>,
  use: GitMutationLockUse<Refusal>,
) {
  return Effect.acquireUseRelease(
    Effect.promise(() => acquireLocks(mutationLocks, [workingPath], use).catch(busyOrThrow)),
    (taken) => {
      if (!(taken instanceof GitMutationLockBusyError)) return effect
      const refused: Effect.Effect<A | Refusal, E, R> = Effect.succeed(use.refused(taken.message))
      return refused
    },
    (taken) => (taken instanceof GitMutationLockBusyError ? Effect.void : Effect.promise(taken)),
  )
}
