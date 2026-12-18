import { removeEmptyFolder } from './platform-files'
import { platformPath } from '../../platform/platform-services'
import { withoutPersonHooks } from './git-child-hooks'
import { applyTreeDelta } from './workspace-handoff-git'
import {
  type CarryProgress,
  carryGit,
  moveCheckout,
  type SubmoduleCarry,
} from './workspace-handoff-submodule-carry'
import { hiddenIsBack, takeBackHidden } from './workspace-handoff-submodule-hidden'
import { removeCopiedLfsObjects } from './workspace-handoff-submodule-lfs-objects'
import { inspectSubmoduleCheckout, moduleGitDir } from './workspace-handoff-submodule-state'
import { applyWorktreeDelta } from './workspace-handoff-worktree-delta'
import { withFileSystem } from '../../platform/platform-file-errors'

/** Removes a checkout the apply created: the folder's content, then its repository. */
async function removeCreatedSubmodule(carry: SubmoduleCarry) {
  const names = await withFileSystem((fs) => fs.readDirectory(carry.folder)).catch(() => [])
  await Promise.all(
    names.map((name) =>
      withFileSystem((fs) =>
        fs.remove(platformPath().join(carry.folder, name), { recursive: true, force: true }),
      ),
    ),
  )
  await withFileSystem((fs) => fs.remove(carry.moduleDir, { recursive: true, force: true }))
  // The folders made for the repository, up to the target's `modules`, when nothing else is there.
  const modulesRoot = platformPath().dirname(moduleGitDir(carry.parentGitDir, 'x'))
  let folder = platformPath().dirname(carry.moduleDir)
  while (folder.startsWith(modulesRoot)) {
    const removed = await withFileSystem((fs) => removeEmptyFolder(fs, folder)).then(
      () => true,
      () => false,
    )
    if (!removed) return
    folder = platformPath().dirname(folder)
  }
}

/**
 * Takes back what the apply did to a checkout the target already had, newest step first. Each
 * step is the reverse of one that was written whole, so nothing the checkout held is discarded:
 * a step Git stopped halfway stays as it is, and {@link submoduleCarryIsUndone} then says so.
 */
async function restoreExistingSubmodule(progress: CarryProgress, before: { head: string }) {
  const { carry } = progress
  const { entry, folder } = carry
  const patch = { projectPath: folder, workingPath: folder, to: entry.head }
  if (progress.hidden) await takeBackHidden(carry)
  if (progress.worktree) {
    await applyWorktreeDelta({
      ...patch,
      from: entry.seed.commit,
      operation: `submodule ${entry.path} worktree undo patch`,
    })
  }
  if (progress.index) {
    await applyTreeDelta({
      ...patch,
      from: `${entry.seed.commit}^`,
      cached: true,
      operation: `submodule ${entry.path} index undo patch`,
    })
  }
  if (!progress.moved) return
  await moveCheckout(carry, { from: entry.head, to: before.head }, 'Putting back')
  const headRef = carry.target?.headRef ?? null
  await carryGit(
    carry,
    headRef === null
      ? ['update-ref', '--no-deref', 'HEAD', before.head]
      : ['symbolic-ref', 'HEAD', headRef],
    'Putting back',
  )
}

/** Why a carried submodule is not as the target had it before the apply, or null when it is. */
export async function submoduleCarryIsUndone(carry: SubmoduleCarry) {
  const checkout = await inspectSubmoduleCheckout(carry.folder)
  if (carry.target === null) {
    const repository = await withFileSystem((fs) => fs.access(carry.moduleDir)).then(
      () => true,
      () => false,
    )
    return checkout === null && !repository
      ? null
      : `submodule ${carry.entry.path} is still checked out there.`
  }
  const back =
    checkout?.head === carry.target.head &&
    checkout.headRef === carry.target.headRef &&
    !checkout.dirty &&
    (await hiddenIsBack(carry))
  return back ? null : `submodule ${carry.entry.path} still differs from the one it had.`
}

/** Takes back one carry, as far as it got; false when it had not touched the target yet. */
async function undoSubmoduleCarry(progress: CarryProgress) {
  const { carry } = progress
  if (carry.target === null) {
    if (progress.created) await removeCreatedSubmodule(carry)
    return progress.created
  }
  if (carry.target.head !== null) {
    await restoreExistingSubmodule(progress, { head: carry.target.head })
  }
  return true
}

/** Takes back every carry that was begun, the last one first, and throws when one is not back. */
export async function undoSubmoduleCarries(started: readonly CarryProgress[]) {
  const [first] = started
  if (first === undefined) return
  // Taking a carry back is as much the app's own work as the carry: no hook of the person runs.
  await withoutPersonHooks(first.carry.parentGitDir, async () => {
    for (const progress of started.toReversed()) {
      const touched = await undoSubmoduleCarry(progress)
      const difference = touched ? await submoduleCarryIsUndone(progress.carry) : null
      if (difference !== null) throw new Error(difference)
      // Once the checkout is back: no file of it needs the bytes the carry copied for it.
      if (touched) await removeCopiedLfsObjects(progress.carry)
    }
  })
}
