import { namedWorkspace } from './workspace-handoff-submodule-refusal'
import { clearApplyMarker, writeApplyMarker } from './workspace-handoff-apply-marker'
import { recoverInterruptedApply } from './workspace-handoff-apply-recovery'
import { recreateFolders } from './workspace-handoff-empty-folders'
import { readSnapshotEmptyFolders } from './workspace-handoff-manifest'
import { asGitMutation } from './workspace-handoff-mutation'
import { planHiddenEdits, takeBackHiddenEdits } from './workspace-handoff-hidden-edits'
import { indexFlagsInPlace, planIndexFlags, setIndexFlags } from './workspace-handoff-index-flags'
import {
  applyTreeDelta,
  requiredGit,
  sameTrees,
  snapshotTrees,
  workspaceTrees,
} from './workspace-handoff-git'
import {
  assertSubmodulesCanRollBack,
  planSubmoduleRollback,
  rollBackSubmodules,
  submodulesRolledBack,
  submodulesStillApplied,
} from './workspace-handoff-submodule-rollback'
import { applyWorktreeDelta } from './workspace-handoff-worktree-delta'

interface SeedRestore {
  readonly projectPath: string
  readonly workingPath: string
  readonly sourceHead: string
  readonly appliedSnapshotRef: string
  readonly targetSnapshotRef: string
}

/**
 * Puts a target back as its own snapshot, taken before the handoff was applied, holds it. It
 * does so only while the target is still exactly what the handoff made it, so an edit made since
 * is never discarded. It runs as one Git mutation of the repository.
 */
export async function restoreWorkspaceHandoffSeed(input: SeedRestore) {
  await asGitMutation(input.workingPath, () => restoreSeed(input))
}

/**
 * The files that hold the bytes of a hidden edit the handoff brought, and did not hold them
 * before it: the target's own snapshot keeps an edit the target already had.
 */
async function hiddenEditsOfHandoff(input: SeedRestore) {
  const [brought, own] = await Promise.all([
    planHiddenEdits({ ...input, snapshotRef: input.appliedSnapshotRef }),
    planHiddenEdits({ ...input, snapshotRef: input.targetSnapshotRef }),
  ])
  const ownBytes = new Map(own.map((edit) => [edit.path, edit.bytes]))
  return brought
    .filter((edit) => edit.holds === 'bytes' && ownBytes.get(edit.path) !== edit.bytes)
    .map((edit) => edit.path)
}

async function restoreSeed(input: SeedRestore) {
  // An apply that never finished is taken back first; the target may then already be back.
  await recoverInterruptedApply(input)
  const targetHead = await requiredGit(
    input.workingPath,
    ['rev-parse', '--verify', 'HEAD'],
    'Resolving target Workspace HEAD for rollback',
  )
  if (targetHead !== input.sourceHead) {
    throw new Error('Target Workspace history changed after the handoff state was applied.')
  }
  const around = await namedWorkspace('target', input.workingPath)
  const [current, applied, target, submodules, flags, hiddenEdits, emptyFolders] =
    await Promise.all([
      workspaceTrees(input.workingPath, { around }),
      snapshotTrees(input.projectPath, input.appliedSnapshotRef, 'applied handoff'),
      snapshotTrees(input.projectPath, input.targetSnapshotRef, 'target rollback'),
      planSubmoduleRollback(input),
      planIndexFlags({ ...input, snapshotRef: input.targetSnapshotRef }),
      hiddenEditsOfHandoff(input),
      readSnapshotEmptyFolders(input.projectPath, input.targetSnapshotRef),
    ])
  // No tree shows an edit Git is told not to look at, so the ones the handoff wrote go back by
  // name, where they still hold its bytes, as the target's own snapshot has the files.
  const takeBackEdits = () =>
    takeBackHiddenEdits({
      ...input,
      snapshotRef: input.appliedSnapshotRef,
      before: input.targetSnapshotRef,
      written: hiddenEdits,
    })
  const isBack = sameTrees(current, target) && (await submodulesRolledBack(submodules))
  if (isBack && indexFlagsInPlace(flags) && hiddenEdits.length === 0) return
  const stillApplied = sameTrees(current, applied) && (await submodulesStillApplied(submodules))
  if (!isBack && !stillApplied) {
    throw new Error('Target Workspace changed after handoff apply; rollback preserved user edits.')
  }
  if (!isBack) await assertSubmodulesCanRollBack(submodules)
  // From its first write to its last the rollback is on record in the checkout, as an apply is:
  // the record holds what the target was before the handoff, which is where a rollback that
  // stops halfway has to end. Whatever opens the checkout next takes it there.
  await writeApplyMarker({
    projectPath: input.projectPath,
    workingPath: input.workingPath,
    snapshotRef: input.appliedSnapshotRef,
    carries: submodules.finished.map((progress) => progress.carry),
    checkout: {
      head: targetHead,
      ...target,
      flags: flags?.wanted ?? null,
      emptyFolders,
      hiddenEdits,
    },
  })
  if (flags) await setIndexFlags(input.workingPath, flags.before, flags.wanted)
  if (!isBack) await rollBackTrees(input, submodules)
  await takeBackEdits()
  // Taking a file out of a folder that held nothing before the apply took the folder with it.
  await recreateFolders(input.workingPath, emptyFolders)
  if (!sameTrees(await workspaceTrees(input.workingPath), target)) {
    throw new Error('Target Workspace did not match its snapshot after handoff rollback.')
  }
  await clearApplyMarker(input.workingPath)
}

/** The submodules, then the project's index and its files, from the handoff's to the target's. */
async function rollBackTrees(
  input: SeedRestore,
  submodules: Awaited<ReturnType<typeof planSubmoduleRollback>>,
) {
  // Submodules first: the project's patches can only remove a submodule's folder once it is empty.
  await rollBackSubmodules(submodules)
  await applyTreeDelta({
    projectPath: input.projectPath,
    workingPath: input.workingPath,
    from: `${input.appliedSnapshotRef}^`,
    to: `${input.targetSnapshotRef}^`,
    cached: true,
    operation: 'Workspace handoff rollback index patch',
  })
  await applyWorktreeDelta({
    projectPath: input.projectPath,
    workingPath: input.workingPath,
    from: input.appliedSnapshotRef,
    to: input.targetSnapshotRef,
    operation: 'Workspace handoff rollback worktree patch',
  })
}
