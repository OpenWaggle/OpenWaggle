import type { GitWorktreeMutationResult } from '@shared/types/git'
import {
  boundGitMutation,
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
} from '../../services/git/git-mutation-bounds'
import { runWithGitMutationLocks } from '../../services/git/mutation-lock'
import { GitMutationLockBusyError } from '../../services/git/mutation-lock-file'
import { runGit } from './run-git'
import { worktreeFailure } from './worktree-failures'

export interface WorktreeCreateOptions {
  readonly signal?: AbortSignal
  /**
   * The new checkout gets the bytes of a file kept with Git LFS from the repository's own `lfs`
   * folder and from nowhere else: a file whose bytes are not there is written as its pointer. A
   * Workspace handoff asks for this, so its target holds what the source holds.
   */
  readonly withoutLfsDownloads?: boolean
  /**
   * Told, under the mutation lock and just before `git worktree add`, whether the add makes the
   * branch (`true`) or checks out one that is there. Read before the lock, a branch made in
   * between was taken for the birth's own, and a refused handoff deleted it.
   */
  readonly onBranch?: (created: boolean) => void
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
