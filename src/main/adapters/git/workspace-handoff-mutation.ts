import { access } from 'node:fs/promises'
import {
  GIT_HANDOFF_WAIT_LIMIT_MS,
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  gitMutationChildBound,
  gitMutationStopMessage,
  runBoundedGitMutation,
} from '../../services/git/git-mutation-bounds'
import { runWithGitMutationLock } from '../../services/git/mutation-lock'
import { GitMutationLockBusyError } from '../../services/git/mutation-lock-file'
import { runGit } from './run-git'
import { STOPPED } from './workspace-handoff-submodule-carry'
import {
  checkoutRoot,
  gitlinksOf,
  submoduleFolder,
  submoduleGit,
} from './workspace-handoff-submodule-state'

/**
 * Runs what a handoff writes into a checkout as every other Git mutation of the repository runs
 * (ADR 0079): alone, under the repository's mutation lock, so a commit, a revert or a worktree
 * change of the same repository waits for it and it waits for them, and with each Git child
 * stopped at the limit of a local mutation. A refusal whose Git was stopped says so. A mutation
 * another OpenWaggle process runs is waited for as long as a commit may take, then refused.
 *
 * The lock is not one a holder can take again: nothing called from `mutate` may take it.
 */
export function asGitMutation<Result>(workingPath: string, mutate: () => Promise<Result>) {
  return runWithGitMutationLock(
    workingPath,
    () => namingIndexLock(workingPath, () => bounded(mutate)),
    { waitLimitMs: GIT_HANDOFF_WAIT_LIMIT_MS },
  )
}

const refusedBeforeAWrite = new WeakSet<Error>()

/**
 * Runs what a handoff reads and checks before its first write into a checkout. A refusal thrown
 * from here is remembered as one that left the checkout as it was.
 */
export async function beforeFirstWrite<Result>(read: () => Promise<Result>) {
  try {
    return await read()
  } catch (refusal) {
    if (refusal instanceof Error) refusedBeforeAWrite.add(refusal)
    throw refusal
  }
}

/**
 * Whether a handoff's refusal left the checkout it was to write as it was: it was thrown before
 * the first write, or the repository's lock was never taken. A sentence added to a refusal on
 * its way out keeps the refusal as its cause.
 */
export function leftCheckoutUntouched(refusal: unknown): boolean {
  if (!(refusal instanceof Error)) return false
  if (refusal instanceof GitMutationLockBusyError || refusedBeforeAWrite.has(refusal)) return true
  return leftCheckoutUntouched(refusal.cause)
}

/**
 * Git writes a checkout's index under a lock file and refuses while one is there. A Git child
 * that was killed while it held the lock leaves it for good, and then every handoff into that
 * checkout fails on it. Whether it is there is read from the folder, not from Git's sentence,
 * which is in the person's language. The file is named and left: a Git of the person's own may
 * be running, and only they can know.
 */
async function namingIndexLock<Result>(workingPath: string, mutate: () => Promise<Result>) {
  try {
    return await mutate()
  } catch (failure) {
    // A refusal of a class of its own is read by its class: it stays what it is.
    if (!(failure instanceof Error) || failure.name !== 'Error') throw failure
    const held = await heldIndexLocks(workingPath).catch(() => [])
    if (held.length === 0) throw failure
    const lines = held.map(
      (lock) =>
        `Git's lock file ${lock} is in the way: a Git command is running in that checkout, or one was stopped while it held the lock. Once no Git runs there, delete that file and hand off again.`,
    )
    throw new Error([failure.message, ...lines].join('\n'), { cause: failure })
  }
}

const INDEX_LOCK = ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock']

function exists(file: string) {
  return access(file).then(
    () => true,
    () => false,
  )
}

/**
 * The index lock files that are on disk for a checkout: its own, and the one of each submodule
 * checked out in it, which has an index and a lock in its own Git directory.
 */
async function heldIndexLocks(workingPath: string) {
  const [own, root, links] = await Promise.all([
    runGit(workingPath, INDEX_LOCK),
    checkoutRoot(workingPath),
    gitlinksOf(workingPath, 'HEAD').catch(() => new Map<string, string>()),
  ])
  const inSubmodules = await Promise.all(
    [...links.keys()].map(async (submodulePath) => {
      const folder = submoduleFolder(root, submodulePath)
      const located = await submoduleGit(folder, INDEX_LOCK).catch(() => null)
      return located?.code === 0 ? located.stdout.trim() : ''
    }),
  )
  const candidates = [own.code === 0 ? own.stdout.trim() : '', ...inSubmodules].filter(
    (lock) => lock !== '',
  )
  const held = await Promise.all(candidates.map(exists))
  return candidates.filter((_lock, index) => held[index])
}

/** With each Git child stopped at the limit of a local mutation, and a refusal that says so. */
async function bounded<Result>(mutate: () => Promise<Result>) {
  // A caller that already runs under a mutation's limit keeps its own.
  if (gitMutationChildBound(undefined) !== undefined) return mutate()
  const { value, stopped } = await runBoundedGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () =>
    mutate().then(
      (result) => ({ result, failure: null }),
      (error: unknown) => ({
        result: null,
        failure: error instanceof Error ? error : new Error(String(error)),
      }),
    ),
  )
  if (value.failure === null) return value.result
  if (stopped === null) throw value.failure
  const why =
    stopped === 'limit'
      ? STOPPED
      : gitMutationStopMessage(stopped, GIT_LOCAL_MUTATION_CHILD_LIMIT_MS)
  throw new Error(`${value.failure.message}\n${why}`, { cause: value.failure })
}
