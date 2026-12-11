import fs from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import { isGitHostDraining } from './git-mutation-bounds'
import {
  acquireGitMutationFileLock,
  GitMutationLockBusyError,
  type GitMutationLockEvent,
} from './mutation-lock-file'

const logger = createLogger('git-mutation-lock')

const mutationLocks = new Map<string, Promise<void>>()
const networkLocks = new Map<string, Promise<void>>()

/** What the lock between processes did that no refusal tells the person: for the Host's log. */
function logLockEvent(event: GitMutationLockEvent) {
  if (event.kind === 'taken-over') {
    logger.warn('Took over a Git mutation lock that its process left behind', { ...event })
    return
  }
  if (event.kind === 'not-released') {
    logger.warn('Left a Git mutation lock file that could not be removed', { ...event })
    return
  }
  logger.warn('Ran a Git mutation without the lock between OpenWaggle processes', { ...event })
}

async function pathExists(candidate: string) {
  return fs.access(candidate).then(
    () => true,
    () => false,
  )
}

async function canonicalGitDirectory(gitEntry: string) {
  const entryStats = await fs.lstat(gitEntry).catch(() => null)
  if (entryStats?.isDirectory()) {
    return fs.realpath(gitEntry).catch(() => path.resolve(gitEntry))
  }
  if (!entryStats?.isFile()) return path.resolve(gitEntry)

  const pointer = await fs.readFile(gitEntry, 'utf8').catch(() => '')
  const gitDirValue = /^gitdir:\s*(.+)$/imu.exec(pointer)?.[1]?.trim()
  if (!gitDirValue) return path.resolve(gitEntry)
  const gitDir = path.resolve(path.dirname(gitEntry), gitDirValue)
  const commonDirValue = await fs
    .readFile(path.join(gitDir, 'commondir'), 'utf8')
    .then((value) => value.trim())
    .catch(() => '')
  const commonDir = commonDirValue ? path.resolve(gitDir, commonDirValue) : gitDir
  return fs.realpath(commonDir).catch(() => commonDir)
}

/** Resolve path aliases and opened subdirectories to one checkout without merging linked worktrees. */
export async function resolveGitWorktreeScope(workingPath: string) {
  const resolvedWorkingPath = await fs.realpath(workingPath).catch(() => path.resolve(workingPath))
  let candidate = resolvedWorkingPath
  while (true) {
    const gitEntry = path.join(candidate, '.git')
    if (await pathExists(gitEntry)) return candidate
    const parent = path.dirname(candidate)
    if (parent === candidate) return resolvedWorkingPath
    candidate = parent
  }
}

/** Resolve every linked worktree in one repository to its common Git directory. */
export async function resolveGitMutationScope(workingPath: string) {
  const checkoutPath = await resolveGitWorktreeScope(workingPath)
  const gitEntry = path.join(checkoutPath, '.git')
  return (await pathExists(gitEntry)) ? canonicalGitDirectory(gitEntry) : checkoutPath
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
      report: logLockEvent,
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
  const canonicalPaths = await Promise.all(workingPaths.map(resolveGitMutationScope))
  const keys = [...new Set(canonicalPaths)].sort()
  const releases: Release[] = []

  try {
    for (const key of keys) {
      releases.push(await acquireLockKey(locks, key, acrossProcesses))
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
