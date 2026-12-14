import { clearApplyMarker } from './workspace-handoff-apply-marker'
import { recreateFolders } from './workspace-handoff-empty-folders'
import { applyTreeDelta, workspaceTrees } from './workspace-handoff-git'
import { takeBackHiddenEdits } from './workspace-handoff-hidden-edits'
import { type IndexFlags, readIndexFlags, setIndexFlags } from './workspace-handoff-index-flags'
import { undoWrittenPaths } from './workspace-handoff-path-undo'
import type { CarryProgress } from './workspace-handoff-submodule-carry'
import { undoSubmoduleCarries } from './workspace-handoff-submodule-undo'
import { applyWorktreeDelta } from './workspace-handoff-worktree-delta'

/** Where a refused handoff apply stands, and the target's trees read before it. */
interface RefusedApply {
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
  /** The target's index and worktree trees before the apply. */
  readonly before: { readonly indexTree: string; readonly worktreeTree: string }
  /** The folders the apply was to write into that held nothing before it, from the top. */
  readonly emptyFolders: readonly string[]
  /** The files the apply set out to give the bytes of an edit Git is told not to look at. */
  readonly hiddenEdits: readonly string[]
  /** The target's index flags before the apply; null when the handoff sets none. */
  readonly flagsBefore: IndexFlags | null
  /** Which of the handoff's two patches `git apply` wrote whole, and whether it reached the flags. */
  readonly applied: {
    readonly index: boolean
    readonly worktree: boolean
    readonly flags: boolean
  }
  /** The submodule carries that were begun, in order. */
  readonly submodules: readonly CarryProgress[]
}

/**
 * Puts a target back as it was before a refused apply, and throws when it is not. A submodule the
 * apply checked out is removed with its repository; one it moved is moved back. A patch that was
 * written whole is applied in reverse, from the handoff's tree to the target's tree before the
 * apply. `git apply` writes a patch only when every file it names holds what that patch expects,
 * here what the handoff wrote, so nothing the target held before is discarded: when someone has
 * changed one of the files since, all stay as they are. A worktree patch that Git stopped halfway
 * is taken back path by path ({@link undoWrittenPaths}), under the same rule for each path.
 */
export async function undoRefusedApply(refused: RefusedApply) {
  // Submodules first: the project's patches can only remove a submodule's folder once it is empty.
  await undoSubmoduleCarries(refused.submodules)
  if (refused.applied.flags && refused.flagsBefore) {
    const current = await readIndexFlags(refused.workingPath)
    await setIndexFlags(refused.workingPath, current, refused.flagsBefore)
  }
  if (refused.applied.worktree) {
    await applyWorktreeDelta({
      projectPath: refused.projectPath,
      workingPath: refused.workingPath,
      from: refused.snapshotRef,
      to: refused.before.worktreeTree,
      operation: 'Workspace handoff worktree undo patch',
    })
  } else {
    await undoWrittenPaths({
      projectPath: refused.projectPath,
      workingPath: refused.workingPath,
      before: refused.before.worktreeTree,
      written: refused.snapshotRef,
    })
  }
  await takeBackHiddenEdits({
    projectPath: refused.projectPath,
    workingPath: refused.workingPath,
    snapshotRef: refused.snapshotRef,
    before: refused.before.worktreeTree,
    written: refused.hiddenEdits,
  })
  // Taking a file out of a folder that held nothing before the apply took the folder with it.
  await recreateFolders(refused.workingPath, refused.emptyFolders)
  if (refused.applied.index) {
    await applyTreeDelta({
      projectPath: refused.projectPath,
      workingPath: refused.workingPath,
      from: `${refused.snapshotRef}^`,
      to: refused.before.indexTree,
      cached: true,
      operation: 'Workspace handoff index undo patch',
    })
  }
  const current = await workspaceTrees(refused.workingPath)
  if (current.indexTree !== refused.before.indexTree) {
    throw new Error('its index still differs from the one it had.')
  }
  if (current.worktreeTree !== refused.before.worktreeTree) {
    throw new Error('its files still differ from the ones it had.')
  }
}

/**
 * The error a refused handoff apply ends with, after its target is put back as it was: the
 * refusal itself, so a retry starts from a clean target, or one that also says the target is not
 * back.
 */
export async function refusalAfterUndo(refusal: unknown, refused: RefusedApply) {
  const reason = refusal instanceof Error ? refusal : new Error(String(refusal))
  try {
    // Neither patch was written: `git apply --cached` writes the index whole or not at all.
    if (refused.applied.index) await undoRefusedApply(refused)
    // The target is as it was, so the record that an apply is under way goes; otherwise it
    // stays, and the next handoff that opens this checkout tries the undo again.
    await clearApplyMarker(refused.workingPath)
    return reason
  } catch (failure) {
    const detail = failure instanceof Error ? failure.message : String(failure)
    return new Error(
      `${reason.message}\nThe target Workspace could not be put back as it was before the apply: ${detail}`,
      { cause: reason },
    )
  }
}
