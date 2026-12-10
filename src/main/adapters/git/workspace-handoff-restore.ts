import { recoverInterruptedApply } from './workspace-handoff-apply-recovery'
import { asGitMutation } from './workspace-handoff-mutation'
import { indexFlagsInPlace, planIndexFlags, setIndexFlags } from './workspace-handoff-index-flags'
import {
  applyTreeDelta,
  requiredGit,
  sameTrees,
  snapshotTrees,
  workspaceTrees,
} from './workspace-handoff-git'
import {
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
  const [current, applied, target, submodules, flags] = await Promise.all([
    workspaceTrees(input.workingPath),
    snapshotTrees(input.projectPath, input.appliedSnapshotRef, 'applied handoff'),
    snapshotTrees(input.projectPath, input.targetSnapshotRef, 'target rollback'),
    planSubmoduleRollback(input),
    planIndexFlags({ ...input, snapshotRef: input.targetSnapshotRef }),
  ])
  const isBack = sameTrees(current, target) && (await submodulesRolledBack(submodules))
  if (isBack && indexFlagsInPlace(flags)) return
  const stillApplied = sameTrees(current, applied) && (await submodulesStillApplied(submodules))
  if (!isBack && !stillApplied) {
    throw new Error('Target Workspace changed after handoff apply; rollback preserved user edits.')
  }
  if (flags) await setIndexFlags(input.workingPath, flags.before, flags.wanted)
  if (isBack) return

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
  if (!sameTrees(await workspaceTrees(input.workingPath), target)) {
    throw new Error('Target Workspace did not match its snapshot after handoff rollback.')
  }
}
