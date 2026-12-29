import type { GitWorktreeInfo, GitWorktreeListResult } from '@shared/types/git'
import { isGitRepository, runGit } from './run-git'
import { isPersonLockField } from './worktree-session-lock'

/**
 * Parse `git worktree list --porcelain -z` output into structured worktree info.
 * Records are separated by an empty line; fields are NUL-separated.
 */
export function parseWorktreeList(stdout: string) {
  const worktrees: GitWorktreeInfo[] = []
  const records = stdout.split('\0\0').filter((record) => record.replace(/\0/g, '').trim())

  let isFirst = true
  for (const record of records) {
    const fields = record.split('\0').filter(Boolean)
    let path = ''
    let head = ''
    let branch: string | null = null
    let detached = false
    let locked = false
    let prunable = false
    for (const field of fields) {
      if (field.startsWith('worktree ')) {
        path = field.slice('worktree '.length)
        continue
      }
      if (field.startsWith('HEAD ')) {
        head = field.slice('HEAD '.length)
        continue
      }
      if (field.startsWith('branch ')) {
        branch = field.slice('branch '.length).replace(/^refs\/heads\//, '')
        continue
      }
      if (field === 'detached') detached = true
      if (field === 'prunable' || field.startsWith('prunable ')) prunable = true
      // OpenWaggle's own lock on a Session worktree is not a person's lock: removal takes it off.
      if (isPersonLockField(field)) locked = true
    }
    if (!path) continue
    worktrees.push({
      path,
      head,
      branch: detached ? null : branch,
      isMain: isFirst,
      ...(locked ? { locked: true } : {}),
      ...(prunable ? { prunable: true } : {}),
    })
    isFirst = false
  }

  return worktrees
}

export async function listGitWorktrees(projectPath: string) {
  if (!(await isGitRepository(projectPath))) {
    const value: GitWorktreeListResult = { worktrees: [] }
    return value
  }
  const result = await runGit(projectPath, ['worktree', 'list', '--porcelain', '-z'])
  if (result.code !== 0) {
    const value: GitWorktreeListResult = { worktrees: [] }
    return value
  }
  const value: GitWorktreeListResult = { worktrees: parseWorktreeList(result.stdout) }
  return value
}
