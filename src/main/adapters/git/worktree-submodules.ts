import path from 'node:path'
import type { GitWorktreeRemovePayload } from '@shared/types/git'
import { type CheckedOutSubmodule, checkedOutSubmodules } from './worktree-submodule-walk'
import { submoduleGit } from './workspace-handoff-submodule-state'
import {
  submoduleUncommittedRefusal,
  uncommittedWorkRefusal,
  worktreeFailure,
} from './worktree-failures'

/** Why a worktree whose submodules could not all be read is kept. */
const UNREADABLE_SUBMODULES =
  'Its submodules could not be checked, so removing it could lose their work.'

/**
 * What of its own the submodule's repository holds that no remote-tracking ref has, or null: a
 * stash, or a commit that a branch, a tag or only a reflog reaches. One process in the usual case;
 * a second tells a stash apart only when something was found.
 */
async function ownCommits(submodule: CheckedOutSubmodule) {
  const own = await submoduleGit(submodule.folder, [
    ...['rev-list', '--all', '--reflog', '--max-count=1', '--not', '--remotes'],
  ])
  if (own.code === 0 && own.stdout.trim() === '') return null
  // A repository that cannot be read is kept, as one that holds something is.
  const stash = await submoduleGit(submodule.folder, [
    'rev-parse',
    '--verify',
    '--quiet',
    'refs/stash',
  ])
  return stash.code === 0 ? 'stash' : 'commits'
}

function ownCommitsSentence(name: string, kind: 'stash' | 'commits') {
  return kind === 'stash'
    ? `Submodule ${name} has stashed changes. Apply or drop them, or force-remove to discard them.`
    : `Submodule ${name} has commits that are not on its remote. Push them, or force-remove to discard them.`
}

/**
 * Why a worktree's submodules keep it, or null. `git worktree remove` refuses every worktree that
 * has a submodule checked out, whatever is in it, so removal checks them here and then forces
 * Git: uncommitted work inside one, and commits that only its repository holds, which is deleted
 * with the worktree.
 */
async function submoduleWorkRefusal(walk: Awaited<ReturnType<typeof checkedOutSubmodules>>) {
  if (!walk.readable) return worktreeFailure('dirty-worktree', UNREADABLE_SUBMODULES)
  for (const submodule of walk.submodules) {
    const name = path.posix.normalize(submodule.path)
    if (submodule.checkout.dirty) return submoduleUncommittedRefusal(name)
    const own = submodule.ownsRepository ? await ownCommits(submodule) : null
    if (own) return worktreeFailure('dirty-worktree', ownCommitsSentence(name, own))
  }
  return null
}

/** Why a worktree is kept: uncommitted work in it, or what its submodules hold. Null when nothing. */
export async function keptWorkRefusal(worktreePath: string) {
  return (
    (await uncommittedWorkRefusal(worktreePath)) ??
    (await submoduleWorkRefusal(await checkedOutSubmodules(worktreePath)))
  )
}

/**
 * What `git worktree remove` is told for a removal, or why the worktree is kept.
 *
 * Git has no flag that ignores a lock but keeps changes, and it refuses every worktree with a
 * submodule checked out unless forced. So for a lock-only force, and for a worktree with a
 * submodule, the changes are checked here, under the mutation lock and just before the forced
 * remove. An explicit force gives the flag twice, which Git requires for a locked worktree, such
 * as one locked during Cleanup. A worktree with a submodule gets it once: enough for the
 * submodules, and a lock still refuses it.
 */
export async function checkWorktreeRemoval(
  worktreePath: string,
  payload: GitWorktreeRemovePayload,
) {
  if (payload.force && !payload.lockOnly) return { refusal: null, force: ['--force', '--force'] }
  const walk = await checkedOutSubmodules(worktreePath)
  // Unread submodules are not vouched for: Git is not forced, and refuses a worktree with one.
  if (!walk.readable) return { refusal: null, force: [] }
  if (!payload.force && walk.submodules.length === 0) return { refusal: null, force: [] }
  const refusal = (await uncommittedWorkRefusal(worktreePath)) ?? (await submoduleWorkRefusal(walk))
  return { refusal, force: payload.force ? ['--force', '--force'] : ['--force'] }
}

/**
 * What Remove would refuse a worktree with for its submodules' work, from the same check, or
 * null: uncommitted work inside one, read in the submodule whatever the project's ignore settings
 * say, or commits only its repository holds. The Settings > Worktrees list asks it, so it never
 * calls a worktree safe that Remove then refuses, and it names the submodule even when the
 * project has changes of its own, which removal reports first.
 */
export function submoduleRemovalRefusal(worktreePath: string) {
  return checkedOutSubmodules(worktreePath)
    .then(submoduleWorkRefusal)
    .then(
      (refusal) => refusal?.message ?? null,
      // A worktree whose submodules cannot be read is kept, as removal keeps it.
      () => UNREADABLE_SUBMODULES,
    )
}
