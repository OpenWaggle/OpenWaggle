import { namedWorkspace } from './workspace-handoff-submodule-refusal'
import { clearApplyMarker, writeApplyMarker } from './workspace-handoff-apply-marker'
import { recoverInterruptedApply } from './workspace-handoff-apply-recovery'
import { refusalAfterUndo } from './workspace-handoff-apply-undo'
import { beforeFirstWrite } from './workspace-handoff-mutation'
import { emptyFoldersOnPaths } from './workspace-handoff-empty-folders'
import {
  applyTreeDelta,
  requiredGit,
  sameTrees,
  snapshotTrees,
  workspaceTrees,
} from './workspace-handoff-git'
import {
  assertHiddenEditsFitTarget,
  hiddenEditsInPlace,
  hiddenEditsToWrite,
  planHiddenEdits,
  writeHiddenEdits,
} from './workspace-handoff-hidden-edits'
import {
  indexFlagsInPlace,
  indexFlagsSet,
  planIndexFlags,
  setIndexFlags,
} from './workspace-handoff-index-flags'
import { assertKindsFitTarget } from './workspace-handoff-kinds-fit-target'
import { readSnapshotCheckout } from './workspace-handoff-manifest'
import { assertNoHiddenEditOfItsOwn } from './workspace-handoff-own-hidden-edits'
import { assertFiltersCanWrite } from './workspace-handoff-required-filters'
import { carrySubmodules } from './workspace-handoff-submodule-apply'
import { assertSubmoduleFiltersCanWrite } from './workspace-handoff-submodule-filters'
import { carriesWithLfsObjects } from './workspace-handoff-submodule-lfs-objects'
import {
  type CarryProgress,
  planSubmoduleCarries,
  submodulesCarried,
} from './workspace-handoff-submodule-carry'
import { assertSubmodulesFitTarget } from './workspace-handoff-submodule-guard'
import { carriesWithHidden } from './workspace-handoff-submodule-hidden'
import { treeChanges, writesRegularFile } from './workspace-handoff-tree-files'
import { applyWorktreeDelta } from './workspace-handoff-worktree-delta'

/** A snapshot to bring a checkout to: the checkout is at `sourceHead`, the snapshot's own HEAD. */
export interface SeedApply {
  readonly projectPath: string
  readonly workingPath: string
  readonly sourceHead: string
  readonly snapshotRef: string
  /** A snapshot of the checkout taken when the handoff began, for an existing Workspace. */
  readonly targetAtStart?: string
}

/**
 * Why a checkout with changes of its own cannot take the snapshot: it had them when the handoff
 * began (QA round 20), or they came since. A new worktree has no snapshot from the start.
 */
async function dirtyTargetSentence(input: SeedApply, headTree: string) {
  if (input.targetAtStart) {
    const atStart = await snapshotTrees(input.projectPath, input.targetAtStart, 'target')
    if (atStart.indexTree !== headTree || atStart.worktreeTree !== headTree) {
      const target = await namedWorkspace('target', input.workingPath)
      return `${target.charAt(0).toUpperCase()}${target.slice(1)} has changes of its own. Commit or discard them there first.`
    }
  }
  return 'Target Workspace became dirty before the handoff state was applied.'
}

/**
 * What an apply reads and checks before it writes: null for a checkout that already holds the
 * snapshot, a refusal for one that cannot take it, else what the writes need. Nothing is written.
 */
async function readApply(input: SeedApply) {
  const targetHead = await requiredGit(
    input.workingPath,
    ['rev-parse', '--verify', 'HEAD'],
    'Resolving target Workspace HEAD',
  )
  if (targetHead !== input.sourceHead) {
    throw new Error('Target Workspace history changed before the handoff state was applied.')
  }
  const around = await namedWorkspace('target', input.workingPath)
  const [before, headTree, seed, planned, flags, hidden] = await Promise.all([
    workspaceTrees(input.workingPath, { around }),
    requiredGit(input.workingPath, ['rev-parse', `${targetHead}^{tree}`], 'Reading target tree'),
    snapshotTrees(input.projectPath, input.snapshotRef, 'handoff'),
    planSubmoduleCarries(input),
    planIndexFlags(input),
    planHiddenEdits(input),
  ])
  // Edits inside a submodule, the index's flags and the edits Git is told not to look at change
  // no tree of the project, so they are compared too.
  const inPlace = [
    sameTrees(before, seed),
    indexFlagsInPlace(flags),
    hiddenEditsInPlace(hidden),
  ].every(Boolean)
  if (inPlace && (await submodulesCarried(planned))) return null
  // Before the first write, and before the plain "dirty": a refusal names the submodule it is about.
  await assertSubmodulesFitTarget({
    ...input,
    trees: { head: headTree, index: seed.indexTree, worktree: seed.worktreeTree },
    carries: planned,
  })
  if (before.indexTree !== headTree || before.worktreeTree !== headTree) {
    throw new Error(await dirtyTargetSentence(input, headTree))
  }
  await assertHiddenEditsFitTarget(hidden, input.workingPath)
  await assertKindsFitTarget({ ...input, hidden })
  await assertNoHiddenEditOfItsOwn({
    workingPath: input.workingPath,
    head: targetHead,
    brought: hidden.map((edit) => edit.path),
  })
  const carries = await carriesWithLfsObjects(await carriesWithHidden(planned))
  const hiddenEdits = hiddenEditsToWrite(hidden).map((edit) => edit.path)
  const changes = await treeChanges(input.projectPath, input.sourceHead, input.snapshotRef)
  await assertFiltersCanWrite(input.workingPath, async () =>
    changes.filter(writesRegularFile).map((change) => change.path),
  )
  await assertSubmoduleFiltersCanWrite(
    carries,
    await readSnapshotCheckout(input.projectPath, input.snapshotRef),
  )
  const emptyFolders = await emptyFoldersOnPaths(
    input.workingPath,
    changes.map((change) => change.path),
  )
  return { targetHead, before, seed, flags, hidden, carries, hiddenEdits, emptyFolders }
}

/**
 * Brings a checkout at the snapshot's HEAD to the snapshot, or refuses and leaves it as it was.
 * The caller holds the repository's mutation lock.
 */
export async function applySeed(input: SeedApply) {
  await recoverInterruptedApply(input)
  const read = await beforeFirstWrite(() => readApply(input))
  if (read === null) return
  const { targetHead, before, seed, flags, hidden, carries, hiddenEdits, emptyFolders } = read

  // A refusal from here on leaves the target as it was: what was applied is taken back first.
  const applied = { index: false, worktree: false, flags: false }
  const submodules: CarryProgress[] = []
  try {
    // Before the first write, and gone after the last: found later, it is of an apply cut short.
    await writeApplyMarker({
      ...input,
      carries,
      checkout: {
        head: targetHead,
        ...before,
        flags: flags?.before ?? null,
        emptyFolders,
        hiddenEdits,
      },
    })
    await applyTreeDelta({
      projectPath: input.projectPath,
      workingPath: input.workingPath,
      from: input.sourceHead,
      to: `${input.snapshotRef}^`,
      cached: true,
      operation: 'Workspace handoff index patch',
    })
    applied.index = true
    await applyWorktreeDelta({
      projectPath: input.projectPath,
      workingPath: input.workingPath,
      from: input.sourceHead,
      to: input.snapshotRef,
      bytesOf: input.snapshotRef,
      operation: 'Workspace handoff worktree patch',
    })
    applied.worktree = true
    await writeHiddenEdits(input.workingPath, hidden)
    await carrySubmodules(carries, submodules)
    if (flags) {
      applied.flags = true
      await setIndexFlags(input.workingPath, flags.before, flags.wanted)
    }
    const carried = sameTrees(await workspaceTrees(input.workingPath), seed)
    if (!carried || !(await indexFlagsSet(input.workingPath, flags))) {
      throw new Error('Target Workspace did not match the handoff snapshot after apply.')
    }
    await clearApplyMarker(input.workingPath)
  } catch (refusal) {
    throw await refusalAfterUndo(refusal, {
      projectPath: input.projectPath,
      workingPath: input.workingPath,
      snapshotRef: input.snapshotRef,
      before,
      flagsBefore: flags?.before ?? null,
      emptyFolders,
      hiddenEdits,
      applied,
      submodules,
    })
  }
}
