import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { isEnoent } from '@shared/utils/node-error'
import { submoduleGit } from './workspace-handoff-submodule-state'
import { worktreeFailure } from './worktree-failures'

/*
 * What a submodule's repository holds of the person's own that removing the worktree would delete
 * with it: commits no remote has, a stash, worktrees of its own (ADR 0060).
 */

/** A parent line of a commit as `--pretty=raw` shows it; its message lines are indented. */
const PARENT_LINE = /^parent ([0-9a-f]+)$/u

/**
 * The commits a shallow repository's history is cut at, and the parents each has in the
 * repository that made it, which `--pretty=raw` shows past the cut: all came from a fetch. A
 * submodule pinned below its branch's tip is one of them, or, when the tip's cut is right above
 * it, a parent of one. None for a whole repository.
 */
async function shallowCommits(folder: string, gitDir: string) {
  const listed = await readFile(path.join(gitDir, 'shallow'), 'utf8').catch((error: unknown) => {
    if (isEnoent(error)) return ''
    throw error
  })
  const cut = listed.split('\n').filter((line) => line !== '')
  if (cut.length === 0) return cut
  const shown = await submoduleGit(folder, ['log', '--pretty=raw', '--no-walk', '--stdin'], {
    input: `${cut.join('\n')}\n`,
  })
  if (shown.code !== 0) throw new Error(`Reading the shallow commits failed: ${shown.stderr}`)
  const parents = shown.stdout.split('\n').flatMap((line) => PARENT_LINE.exec(line)?.[1] ?? [])
  return [...cut, ...parents]
}

/**
 * Whether every commit the quick look found came from the remote: one the reflog of a
 * remote-tracking branch still names after the remote rewrote it, or one a shallow fetch stopped
 * at, such as a submodule pinned below its branch's tip, whose history is cut so no remote branch
 * reaches it here. Only the reflogs of HEAD, the branches and the stash are the person's. Two
 * processes, three in a shallow repository; anything that cannot be read answers no.
 */
async function onlyFromTheRemote(folder: string, gitDir: string) {
  const logged = await submoduleGit(folder, [
    ...['log', '--walk-reflogs', '--format=%H', '--branches', '--glob=refs/stash', 'HEAD'],
  ])
  if (logged.code !== 0) return false
  const reached = new Set(logged.stdout.split('\n').filter((line) => line !== ''))
  const fetched = (await shallowCommits(folder, gitDir)).map((commit) => `^${commit}`)
  // A parent the repository does not have is passed over (`--ignore-missing`).
  const own = await submoduleGit(
    folder,
    ['rev-list', '--stdin', '--ignore-missing', '--all', '--max-count=1', '--not', '--remotes'],
    { input: `${[...reached, ...fetched].join('\n')}\n` },
  )
  return own.code === 0 && own.stdout.trim() === ''
}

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
