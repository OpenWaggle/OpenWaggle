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

/**
 * Puts a target back as its own snapshot, taken before the handoff was applied, holds it. It
 * does so only while the target is still exactly what the handoff made it, so an edit made since
 * is never discarded.
 */
export async function restoreWorkspaceHandoffSeed(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly sourceHead: string
  readonly appliedSnapshotRef: string
  readonly targetSnapshotRef: string
}) {
  const targetHead = await requiredGit(
    input.workingPath,
    ['rev-parse', '--verify', 'HEAD'],
    'Resolving target Workspace HEAD for rollback',
  )
  if (targetHead !== input.sourceHead) {
    throw new Error('Target Workspace history changed after the handoff state was applied.')
  }
  const [current, applied, target, submodules] = await Promise.all([
    workspaceTrees(input.workingPath),
    snapshotTrees(input.projectPath, input.appliedSnapshotRef, 'applied handoff'),
    snapshotTrees(input.projectPath, input.targetSnapshotRef, 'target rollback'),
    planSubmoduleRollback(input),
  ])
  if (sameTrees(current, target) && (await submodulesRolledBack(submodules))) return
  if (!sameTrees(current, applied) || !(await submodulesStillApplied(submodules))) {
    throw new Error('Target Workspace changed after handoff apply; rollback preserved user edits.')
  }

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
