import { runGit } from './run-git'
import { writeLfsFilesOf } from './workspace-handoff-lfs'
import { worktreeFailure } from './worktree-failures'
import { unlockSessionWorktree } from './worktree-session-lock'

/*
 * A worktree made without LFS downloads has its LFS files as pointers when `git worktree add`
 * ends, and gets their bytes from the repository's own `lfs` folder right after. When that
 * failed (a full disk, an object that cannot be read), the worktree stayed, registered and half
 * written, with the branch made for it: the next try found the branch, then a folder in use.
 *
 * The worktree is removed again instead. It was made a moment ago, under the repository's
 * mutation lock, and holds nothing of a person's yet.
 */

interface NewWorktree {
  readonly projectPath: string
  readonly worktreePath: string
  readonly branch: string
  /** `git worktree add` made the branch: it was not there before. */
  readonly createdBranch: boolean
}

function said(result: { readonly stderr: string }) {
  return result.stderr.trim() || 'Git returned an error.'
}

/** `text` as a sentence of its own. */
export function sentence(text: string) {
  const trimmed = text.trim()
  return /[.!?]$/u.test(trimmed) ? trimmed : `${trimmed}.`
}

/** Removes the worktree and the branch made for it. Answers why it could not, or null. */
export async function removeNewWorktree(created: NewWorktree) {
  const { projectPath, worktreePath, branch } = created
  // Forced: the checkout holds files half written, which Git takes for changes. A single force
  // does not pass a lock, and a refused handoff removes a worktree the birth has locked.
  await unlockSessionWorktree(projectPath, worktreePath)
  const removed = await runGit(projectPath, ['worktree', 'remove', '--force', worktreePath])
  if (removed.code !== 0) return said(removed)
  if (!created.createdBranch) return null
  const deleted = await runGit(projectPath, ['update-ref', '-d', `refs/heads/${branch}`])
  return deleted.code === 0 ? null : said(deleted)
}

/**
 * Gives the files kept with Git LFS in a worktree `git worktree add` has just made their bytes.
 * Answers null, or, with the worktree removed again, the failure that says why.
 */
export async function giveNewWorktreeLfsBytes(created: NewWorktree) {
  try {
    await writeLfsFilesOf(created.worktreePath, 'HEAD')
    return null
  } catch (error) {
    const why = sentence(error instanceof Error ? error.message : String(error))
    const kept = await removeNewWorktree(created)
    const then =
      kept === null
        ? 'The worktree was removed again.'
        : `The new worktree at ${created.worktreePath} could not be removed again: ${sentence(kept)}`
    return worktreeFailure(
      'unknown',
      `The files kept with Git LFS could not be given their content in the new worktree: ${why} ${then}`,
    )
  }
}
