import type { GitWorktreeMutationResult } from '@shared/types/git'
import {
  boundGitMutation,
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
} from '../../services/git/git-mutation-bounds'
import { runWithGitMutationLocks } from '../../services/git/mutation-lock'
import { GitMutationLockBusyError } from '../../services/git/mutation-lock-file'
import { runGit } from './run-git'
import { isSameFolder, worktreeFailure } from './worktree-failures'

export interface WorktreeCreateOptions {
  readonly signal?: AbortSignal
  /**
   * The new checkout gets the bytes of a file kept with Git LFS from the repository's own `lfs`
   * folder and from nowhere else: a file whose bytes are not there is written as its pointer. A
   * Workspace handoff asks for this, so its target holds what the source holds.
   */
  readonly withoutLfsDownloads?: boolean
  /**
   * When true, refuse if `branch` already exists instead of attaching to a surviving branch.
   * Set for explicit user-supplied branch names so a new worktree never silently adopts an
   * unrelated existing branch and ignores `baseRef` / `Start from remote`.
   */
  readonly requireNewBranch?: boolean
  /**
   * Told, under the mutation lock and just before `git worktree add`, whether the add makes the
   * branch (`true`) or checks out one that is there. Read before the lock, a branch made in
   * between was taken for the birth's own, and a refused handoff deleted it.
   */
  readonly onBranch?: (created: boolean) => void
  /** Called with live 0..100 checkout percentages from `git worktree add --no-quiet`. */
  readonly onCheckoutProgress?: (percentage: number) => void
  /**
   * When true on supported platforms (macOS APFS), accelerate brand-new worktree creation via
   * copy-on-write cloning of clean tracked top-level entries before falling back to Git checkout.
   */
  readonly fastCheckout?: boolean
}

export function runWorktreeGit(projectPath: string, args: string[], signal?: AbortSignal) {
  return signal ? runGit(projectPath, args, { signal }) : runGit(projectPath, args)
}

export function throwIfGitAborted(signal?: AbortSignal, result?: { readonly aborted?: boolean }) {
  signal?.throwIfAborted()
  if (!result?.aborted) return
  const error = new Error('Git operation was aborted.')
  error.name = 'AbortError'
  throw error
}

/**
 * Runs what adds or removes a worktree as a Git mutation of every repository it touches: alone
 * under their locks, with each Git child stopped at a local mutation's limit (a `post-checkout`
 * hook or an LFS filter that waits must not hold the lock forever). A lock another OpenWaggle
 * process kept past a local mutation's wait is a refusal like any other, with its sentence.
 */
export function asWorktreeMutation(
  workingPaths: readonly string[],
  mutate: () => Promise<GitWorktreeMutationResult>,
) {
  return runWithGitMutationLocks(
    workingPaths,
    () => boundGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, mutate),
    { waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS },
  ).catch((error: unknown) => {
    if (error instanceof GitMutationLockBusyError) return worktreeFailure('unknown', error.message)
    throw error
  })
}

/**
 * The worktree path that currently has `branch` checked out, or null when nothing does.
 *
 * Parses `git worktree list --porcelain`, whose records are `worktree <path>` followed by
 * `branch refs/heads/<name>` for attached worktrees (detached ones report `detached` instead).
 */
export async function branchWorktreeHolder(
  projectPath: string,
  branch: string,
  signal?: AbortSignal,
) {
  const result = await runWorktreeGit(projectPath, ['worktree', 'list', '--porcelain'], signal)
  throwIfGitAborted(signal, result)
  if (result.code !== 0) return null

  let currentPath: string | null = null
  for (const line of result.stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      currentPath = line.slice('worktree '.length).trim()
      continue
    }
    if (line === `branch refs/heads/${branch}`) return currentPath
  }
  return null
}

/** The refusal for a branch another worktree has checked out, or null. */
export async function checkedOutElsewhere(
  projectPath: string,
  branch: string,
  worktreePath: string,
  signal: AbortSignal | undefined,
) {
  const holder = await branchWorktreeHolder(projectPath, branch, signal)
  /*
   * Compared through realpath. `git worktree list` prints the canonical path, so a requested path
   * that traverses a symlink - a temporary directory under /var on macOS, for example - never
   * matched, and the caller was told the branch was checked out in the very path it had asked for
   * instead of getting `worktree-exists`. The two codes are semantically distinct on purpose.
   */
  if (holder === null || (await isSameFolder(holder, worktreePath))) return null
  return worktreeFailure(
    'branch-checked-out-elsewhere',
    `Branch "${branch}" is already checked out in ${holder}.`,
  )
}
