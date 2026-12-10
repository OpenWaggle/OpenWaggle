import { runGit } from './run-git'
import { refusalAfterUndo } from './workspace-handoff-apply-undo'
import {
  applyTreeDelta,
  requiredGit,
  SNAPSHOT_INDEX_SUBJECT,
  SNAPSHOT_WORKTREE_SUBJECT,
  snapshotCommit,
  workspaceTrees,
  ZERO_OBJECT_ID,
} from './workspace-handoff-git'
import {
  readSnapshotSubmodules,
  snapshotMessage,
  type SubmoduleEntry,
} from './workspace-handoff-manifest'
import { carrySubmodules } from './workspace-handoff-submodule-apply'
import {
  assertCarriesFitTarget,
  type CarryProgress,
  planSubmoduleCarries,
  submodulesCarried,
} from './workspace-handoff-submodule-carry'
import {
  captureSubmoduleSeeds,
  releaseSubmoduleSeeds,
  submoduleLinks,
} from './workspace-handoff-submodule-capture'

interface Trees {
  readonly indexTree: string
  readonly worktreeTree: string
}

export interface WorkspaceHandoffSeed {
  readonly sourceHead: string
  readonly snapshotRef: string
}

function handoffRef(workspaceId: string) {
  return `refs/openwaggle/workspace-handoffs/${workspaceId}`
}

async function existingSeed(projectPath: string, workspaceId: string) {
  const snapshotRef = handoffRef(workspaceId)
  const current = await runGit(projectPath, [
    'rev-parse',
    '--verify',
    '--quiet',
    `${snapshotRef}^{commit}`,
  ])
  if (current.code !== 0) return null
  const sourceHead = await requiredGit(
    projectPath,
    ['rev-parse', `${snapshotRef}^^`],
    'Reading handoff base',
  )
  return { sourceHead, snapshotRef } satisfies WorkspaceHandoffSeed
}

export async function captureWorkspaceHandoffSeed(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly workspaceId: string
}) {
  const retained = await existingSeed(input.projectPath, input.workspaceId)
  if (retained) return retained
  const sourceHead = await requiredGit(
    input.workingPath,
    ['rev-parse', '--verify', 'HEAD'],
    'Resolving Workspace HEAD',
  )
  const trees = await workspaceTrees(input.workingPath)
  const submodules = await captureSubmoduleSeeds({
    workingPath: input.workingPath,
    workspaceId: input.workspaceId,
    links: await submoduleLinks(input.workingPath, {
      head: sourceHead,
      index: trees.indexTree,
      worktree: trees.worktreeTree,
    }),
  })
  try {
    return await anchorSnapshot({ ...input, sourceHead, trees, submodules })
  } catch (error) {
    await releaseSubmoduleSeeds(submodules)
    throw error
  }
}

/** Commits a captured checkout as a snapshot and anchors it; a capture that lost a race answers the winner's. */
async function anchorSnapshot(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly workspaceId: string
  readonly sourceHead: string
  readonly trees: Trees
  readonly submodules: readonly SubmoduleEntry[]
}) {
  const stagedCommit = await snapshotCommit({
    workingPath: input.workingPath,
    tree: input.trees.indexTree,
    parent: input.sourceHead,
    message: SNAPSHOT_INDEX_SUBJECT,
    operation: 'Creating Workspace index handoff snapshot',
  })
  const worktreeCommit = await snapshotCommit({
    workingPath: input.workingPath,
    tree: input.trees.worktreeTree,
    parent: stagedCommit,
    message: snapshotMessage(SNAPSHOT_WORKTREE_SUBJECT, input.submodules),
    operation: 'Creating Workspace handoff snapshot',
  })
  const snapshotRef = handoffRef(input.workspaceId)
  const anchored = await runGit(input.projectPath, [
    'update-ref',
    snapshotRef,
    worktreeCommit,
    ZERO_OBJECT_ID,
  ])
  if (anchored.code === 0) return { sourceHead: input.sourceHead, snapshotRef }
  const raced = await existingSeed(input.projectPath, input.workspaceId)
  if (!raced) {
    throw new Error(
      `Anchoring Workspace handoff snapshot failed: ${anchored.stderr.trim() || 'Git returned an error.'}`,
    )
  }
  // The other capture's snapshot stands, with its own submodule snapshots: these are not used.
  await releaseSubmoduleSeeds(input.submodules)
  return raced
}

/** The index tree and the worktree tree a handoff snapshot holds; `label` names it in an error. */
async function snapshotTrees(projectPath: string, snapshotRef: string, label: string) {
  const [indexTree, worktreeTree] = await Promise.all([
    requiredGit(
      projectPath,
      ['rev-parse', `${snapshotRef}^1^{tree}`],
      `Reading ${label} index tree`,
    ),
    requiredGit(
      projectPath,
      ['rev-parse', `${snapshotRef}^{tree}`],
      `Reading ${label} worktree tree`,
    ),
  ])
  return { indexTree, worktreeTree }
}

function sameTrees(left: Trees, right: Trees) {
  return left.indexTree === right.indexTree && left.worktreeTree === right.worktreeTree
}

export async function assertWorkspaceMatchesHandoffSeed(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly snapshotRef: string
}) {
  const [current, seed] = await Promise.all([
    workspaceTrees(input.workingPath),
    snapshotTrees(input.projectPath, input.snapshotRef, 'reserved handoff'),
  ])
  if (!sameTrees(current, seed) || !(await submodulesCarried(await planSubmoduleCarries(input)))) {
    throw new Error('Source Workspace changed after handoff admission.')
  }
}

export async function applyWorkspaceHandoffSeed(input: {
  readonly projectPath: string
  readonly workingPath: string
  readonly sourceHead: string
  readonly snapshotRef: string
}) {
  const targetHead = await requiredGit(
    input.workingPath,
    ['rev-parse', '--verify', 'HEAD'],
    'Resolving target Workspace HEAD',
  )
  if (targetHead !== input.sourceHead) {
    throw new Error('Target Workspace history changed before the handoff state was applied.')
  }
  const [before, headTree, seed, carries] = await Promise.all([
    workspaceTrees(input.workingPath),
    requiredGit(input.workingPath, ['rev-parse', `${targetHead}^{tree}`], 'Reading target tree'),
    snapshotTrees(input.projectPath, input.snapshotRef, 'handoff'),
    planSubmoduleCarries(input),
  ])
  // Edits inside a submodule change no tree of the project, so the submodules are compared too.
  if (sameTrees(before, seed) && (await submodulesCarried(carries))) return
  if (before.indexTree !== headTree || before.worktreeTree !== headTree) {
    throw new Error('Target Workspace became dirty before the handoff state was applied.')
  }
  assertCarriesFitTarget(carries)

  // A refusal from here on leaves the target as it was: what was applied is taken back first.
  const applied = { index: false, worktree: false }
  const submodules: CarryProgress[] = []
  try {
    await applyTreeDelta({
      projectPath: input.projectPath,
      workingPath: input.workingPath,
      from: input.sourceHead,
      to: `${input.snapshotRef}^`,
      cached: true,
      operation: 'Workspace handoff index patch',
    })
    applied.index = true
    await applyTreeDelta({
      projectPath: input.projectPath,
      workingPath: input.workingPath,
      from: input.sourceHead,
      to: input.snapshotRef,
      cached: false,
      operation: 'Workspace handoff worktree patch',
    })
    applied.worktree = true
    await carrySubmodules(carries, submodules)
    if (!sameTrees(await workspaceTrees(input.workingPath), seed)) {
      throw new Error('Target Workspace did not match the handoff snapshot after apply.')
    }
  } catch (refusal) {
    throw await refusalAfterUndo(refusal, {
      projectPath: input.projectPath,
      workingPath: input.workingPath,
      snapshotRef: input.snapshotRef,
      before,
      applied,
      submodules,
    })
  }
}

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
  const [current, applied, target] = await Promise.all([
    workspaceTrees(input.workingPath),
    snapshotTrees(input.projectPath, input.appliedSnapshotRef, 'applied handoff'),
    snapshotTrees(input.projectPath, input.targetSnapshotRef, 'target rollback'),
  ])
  if (sameTrees(current, target)) return
  if (!sameTrees(current, applied)) {
    throw new Error('Target Workspace changed after handoff apply; rollback preserved user edits.')
  }

  await applyTreeDelta({
    projectPath: input.projectPath,
    workingPath: input.workingPath,
    from: `${input.appliedSnapshotRef}^`,
    to: `${input.targetSnapshotRef}^`,
    cached: true,
    operation: 'Workspace handoff rollback index patch',
  })
  await applyTreeDelta({
    projectPath: input.projectPath,
    workingPath: input.workingPath,
    from: input.appliedSnapshotRef,
    to: input.targetSnapshotRef,
    cached: false,
    operation: 'Workspace handoff rollback worktree patch',
  })
  if (!sameTrees(await workspaceTrees(input.workingPath), target)) {
    throw new Error('Target Workspace did not match its snapshot after handoff rollback.')
  }
}

/** Deletes a snapshot's ref, and first the refs of the submodule snapshots it records. */
export async function releaseWorkspaceHandoffSeed(projectPath: string, snapshotRef: string) {
  const anchored = await runGit(projectPath, ['rev-parse', '--verify', '--quiet', snapshotRef])
  if (anchored.code === 0) {
    await releaseSubmoduleSeeds(await readSnapshotSubmodules(projectPath, snapshotRef))
  }
  await requiredGit(
    projectPath,
    ['update-ref', '-d', snapshotRef],
    'Releasing Workspace handoff snapshot',
  )
}
