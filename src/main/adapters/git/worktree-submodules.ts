import path from 'node:path'
import { nulSeparatedEntries, streamGit } from './stream-git'
import {
  checkoutGitDir,
  checkoutRoot,
  inspectSubmoduleCheckout,
  submoduleFolder,
  submoduleGit,
  submoduleLayout,
} from './workspace-handoff-submodule-state'
import type { GitWorktreeRemovePayload } from '@shared/types/git'
import { mapWithConcurrency } from '../../utils/map-with-concurrency'
import { uncommittedWorkRefusal, worktreeFailure } from './worktree-failures'

/**
 * Submodules read at once for one worktree. Reading one runs up to three Git processes, and the
 * Settings > Worktrees list reads several worktrees, so a repository with many submodules must
 * not start a process for every one of them at once.
 */
const SUBMODULE_READ_CONCURRENCY = 4

/** The mode of an index entry that names a submodule's commit. */
const GITLINK_MODE = '160000 '

/** The submodule paths in a checkout's index. */
async function indexedSubmodulePaths(worktreePath: string) {
  const paths: string[] = []
  const entries = nulSeparatedEntries((entry) => {
    if (entry.startsWith(GITLINK_MODE)) paths.push(entry.slice(entry.indexOf('\t') + 1))
  })
  const listed = await streamGit(worktreePath, ['ls-files', '--stage', '-z'], (chunk) =>
    entries.push(chunk),
  )
  entries.end()
  return listed.code === 0 ? paths : []
}

/**
 * The submodules checked out in a worktree. A worktree that cannot be read answers none, and Git
 * then decides on its own, which refuses every worktree that has one.
 */
async function checkedOutSubmodules(worktreePath: string) {
  try {
    const paths = await indexedSubmodulePaths(worktreePath)
    if (paths.length === 0) return []
    const [root, parentGitDir] = await Promise.all([
      checkoutRoot(worktreePath),
      checkoutGitDir(worktreePath),
    ])
    const found = await mapWithConcurrency(
      paths,
      SUBMODULE_READ_CONCURRENCY,
      async (submodulePath) => {
        const folder = submoduleFolder(root, submodulePath)
        const checkout = await inspectSubmoduleCheckout(folder)
        if (checkout === null) return null
        const layout = submoduleLayout({ parentGitDir, folder, gitDir: checkout.gitDir })
        // Its repository is deleted with the worktree unless it is kept somewhere else.
        return {
          path: submodulePath,
          folder,
          checkout,
          ownsRepository: layout.kind !== 'elsewhere',
        }
      },
    )
    return found.filter((submodule) => submodule !== null)
  } catch {
    return []
  }
}

type CheckedOutSubmodule = Awaited<ReturnType<typeof checkedOutSubmodules>>[number]

/** Whether a ref of the submodule's repository holds a commit that no remote-tracking ref has. */
async function holdsCommitsOfItsOwn(submodule: CheckedOutSubmodule) {
  const own = await submoduleGit(submodule.folder, [
    ...['rev-list', '--all', '--max-count=1', '--not', '--remotes'],
  ])
  // A repository that cannot be read is kept, as one that holds something is.
  return own.code !== 0 || own.stdout.trim() !== ''
}

/**
 * Why a worktree's submodules keep it, or null. `git worktree remove` refuses every worktree that
 * has a submodule checked out, whatever is in it, so removal checks them here and then forces
 * Git: uncommitted work inside one, and commits that only its repository holds, which is deleted
 * with the worktree.
 */
async function submoduleWorkRefusal(submodules: readonly CheckedOutSubmodule[]) {
  for (const submodule of submodules) {
    const name = path.posix.normalize(submodule.path)
    if (submodule.checkout.dirty) {
      return worktreeFailure(
        'dirty-worktree',
        `Submodule ${name} has uncommitted changes. Commit and push them, or force-remove to discard them.`,
      )
    }
    if (submodule.ownsRepository && (await holdsCommitsOfItsOwn(submodule))) {
      return worktreeFailure(
        'dirty-worktree',
        `Submodule ${name} has commits that are not on its remote. Push them, or force-remove to discard them.`,
      )
    }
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
  const submodules = await checkedOutSubmodules(worktreePath)
  if (!payload.force && submodules.length === 0) return { refusal: null, force: [] }
  const refusal =
    (await uncommittedWorkRefusal(worktreePath)) ?? (await submoduleWorkRefusal(submodules))
  return { refusal, force: payload.force ? ['--force', '--force'] : ['--force'] }
}

/**
 * What Remove would refuse a worktree with for its submodules, from the same check, or null. The
 * Settings > Worktrees list asks it, so it never calls a worktree safe that Remove then refuses.
 */
export function submoduleRemovalRefusal(worktreePath: string) {
  return checkWorktreeRemoval(worktreePath, { path: worktreePath }).then(
    (checked) => checked.refusal?.message ?? null,
    // A worktree whose submodules cannot be read is kept, as removal keeps it.
    () => 'Its submodules could not be checked, so removing it could lose their work.',
  )
}
