import { realpath } from 'node:fs/promises'
import { runWorktreeGit, throwIfGitAborted } from './worktree-git'
import { worktreeFailure } from './worktree-failures'

/*
 * Which worktree has a branch checked out, for a worktree add that would check the branch out
 * too.
 */

/** Whether two paths name the same tree, resolving symlinks; falls back to a plain compare. */
export async function isSamePath(left: string, right: string) {
  if (left === right) return true
  try {
    return (await realpath(left)) === (await realpath(right))
  } catch {
    return false
  }
}

/**
 * The worktree path that currently has `branch` checked out, or null when nothing does.
 *
 * Parses `git worktree list --porcelain`, whose records are `worktree <path>` followed by
 * `branch refs/heads/<name>` for attached worktrees (detached ones report `detached` instead).
 */
async function branchWorktreeHolder(projectPath: string, branch: string, signal?: AbortSignal) {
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
  if (holder === null || (await isSamePath(holder, worktreePath))) return null
  return worktreeFailure(
    'branch-checked-out-elsewhere',
    `Branch "${branch}" is already checked out in ${holder}.`,
  )
}
