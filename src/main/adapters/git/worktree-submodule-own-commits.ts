import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { isEnoent } from '@shared/utils/node-error'
import { submoduleGit } from './workspace-handoff-submodule-state'
import { onlyFromTheRemote } from './worktree-submodule-fetched-commits'
import { worktreeFailure } from './worktree-failures'

/*
 * What a submodule's repository holds of the person's own that removing the worktree would delete
 * with it: commits no remote has, a stash, worktrees of its own (ADR 0060).
 */

/**
 * What of its own the submodule's repository holds that no remote-tracking ref has, or null: a
 * stash, or a commit that a branch, a tag or only a reflog reaches. One process in the usual case;
 * when that finds something, `onlyFromTheRemote` looks again, and one more tells a stash apart.
 * A commit only a tag reaches is the person's: whether a tag came from a fetch is not recorded.
 */
async function ownCommits(folder: string, gitDir: string) {
  const git = (args: string[]) => submoduleGit(folder, args)
  const own = await git(['rev-list', '--all', '--reflog', '--max-count=1', '--not', '--remotes'])
  if (own.code === 0 && own.stdout.trim() === '') return null
  const fromTheRemote =
    own.code === 0 && (await onlyFromTheRemote(folder, gitDir).catch(() => false))
  if (fromTheRemote) return null
  // A repository that cannot be read is kept, as one that holds something is.
  const stash = await git(['rev-parse', '--verify', '--quiet', 'refs/stash'])
  return stash.code === 0 ? 'stash' : 'commits'
}

function ownCommitsSentence(name: string, kind: 'stash' | 'commits') {
  return kind === 'stash'
    ? `Submodule ${name} has stashed changes. Apply or drop them, or force-remove to discard them.`
    : `Submodule ${name} has commits that are not on its remote's branches, some possibly only in its reflog. Push the ones you want to keep, or force-remove to discard them.`
}

/**
 * Whether a repository has worktrees of its own (`git worktree add` in the submodule): Git keeps
 * each one's index, HEAD and submodule repositories under the repository's `worktrees` folder,
 * which is deleted with it, and nothing else reads them. A stale entry counts too. A folder that
 * cannot be read throws.
 */
async function hasWorktreesOfItsOwn(gitDir: string) {
  const entries = await readdir(path.join(gitDir, 'worktrees')).catch((error: unknown) => {
    if (isEnoent(error)) return []
    throw error
  })
  return entries.length > 0
}

/**
 * Why a checked-out submodule whose repository goes with the worktree keeps it, or null: commits
 * or a stash only its repository holds, or worktrees of its own. Throws when they cannot be read.
 */
export async function ownRepositoryRefusal(name: string, folder: string, gitDir: string) {
  const own = await ownCommits(folder, gitDir)
  if (own) return worktreeFailure('dirty-worktree', ownCommitsSentence(name, own))
  if (await hasWorktreesOfItsOwn(gitDir)) {
    return worktreeFailure(
      'dirty-worktree',
      `Submodule ${name} has worktrees of its own. Remove them, or force-remove to discard them.`,
    )
  }
  return null
}
