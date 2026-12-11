import { runGit } from './run-git'
import { clearApplyMarker, writeApplyMarker } from './workspace-handoff-apply-marker'
import {
  recoverInterruptedApply,
  recoverInterruptedApplyUnlocked,
} from './workspace-handoff-apply-recovery'
import { refusalAfterUndo } from './workspace-handoff-apply-undo'
import { emptyFoldersOnPaths } from './workspace-handoff-empty-folders'
import { snapshotCommits } from './workspace-handoff-file-bytes'
import {
  applyTreeDelta,
  requiredGit,
  sameTrees,
  SNAPSHOT_WORKTREE_SUBJECT,
  snapshotTrees,
  type Trees,
  workspaceTrees,
  ZERO_OBJECT_ID,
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
import { snapshotMessage, type SubmoduleEntry } from './workspace-handoff-manifest'
import { asGitMutation } from './workspace-handoff-mutation'
import { assertFiltersCanWrite } from './workspace-handoff-required-filters'
import { carrySubmodules } from './workspace-handoff-submodule-apply'
import {
  type CarryProgress,
  planSubmoduleCarries,
  submodulesCarried,
} from './workspace-handoff-submodule-carry'
import {
  captureSubmoduleSeeds,
  releaseRecordedSubmoduleSeeds,
  releaseSubmoduleSeeds,
} from './workspace-handoff-submodule-capture'
import { assertSubmodulesFitTarget } from './workspace-handoff-submodule-guard'
import type { WorkspaceRole } from './workspace-handoff-submodule-refusal'
import { submoduleLinks } from './workspace-handoff-submodule-state'
import { treeChanges, writesRegularFile } from './workspace-handoff-tree-files'
import { applyWorktreeDelta } from './workspace-handoff-worktree-delta'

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
  /** The part this Workspace has in the handoff, for a refusal's sentence; the source unless said. */
  readonly role?: WorkspaceRole
}) {
  // The checkout is read here: an apply into it that never finished is taken back first.
  await recoverInterruptedApplyUnlocked(input)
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
    role: input.role ?? 'source',
    // By tree, so trees that are equal, as HEAD's and a clean index's are, are listed once.
    links: await submoduleLinks(input.workingPath, {
      head: await requiredGit(
        input.workingPath,
        ['rev-parse', `${sourceHead}^{tree}`],
        'Reading Workspace HEAD tree',
      ),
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
  const worktreeCommit = await snapshotCommits({
    workingPath: input.workingPath,
    head: input.sourceHead,
    trees: input.trees,
    message: snapshotMessage(SNAPSHOT_WORKTREE_SUBJECT, {
      checkout: input.workingPath,
      submodules: input.submodules,
    }),
    label: 'Workspace',
    withHiddenEdits: true,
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

interface SeedApply {
  readonly projectPath: string
  readonly workingPath: string
  readonly sourceHead: string
  readonly snapshotRef: string
}

/**
 * Brings a checkout at the snapshot's HEAD to the snapshot, or refuses and leaves it as it was.
 * The apply and the undo of a refused one run as one Git mutation of the repository.
 */
export async function applyWorkspaceHandoffSeed(input: SeedApply) {
  await asGitMutation(input.workingPath, () => applySeed(input))
}

async function applySeed(input: SeedApply) {
  await recoverInterruptedApply(input)
  const targetHead = await requiredGit(
    input.workingPath,
    ['rev-parse', '--verify', 'HEAD'],
    'Resolving target Workspace HEAD',
  )
  if (targetHead !== input.sourceHead) {
    throw new Error('Target Workspace history changed before the handoff state was applied.')
  }
  const [before, headTree, seed, carries, flags, hidden] = await Promise.all([
    workspaceTrees(input.workingPath),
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
  if (inPlace && (await submodulesCarried(carries))) return
  // Before the first write, and before the plain "dirty": a refusal names the submodule it is about.
  await assertSubmodulesFitTarget({
    ...input,
    trees: { head: headTree, index: seed.indexTree, worktree: seed.worktreeTree },
    carries,
  })
  if (before.indexTree !== headTree || before.worktreeTree !== headTree) {
    throw new Error('Target Workspace became dirty before the handoff state was applied.')
  }
  assertHiddenEditsFitTarget(hidden, input.workingPath)
  const hiddenEdits = hiddenEditsToWrite(hidden).map((edit) => edit.path)
  const changes = await treeChanges(input.projectPath, input.sourceHead, input.snapshotRef)
  await assertFiltersCanWrite(input.workingPath, async () =>
    changes.filter(writesRegularFile).map((change) => change.path),
  )
  const emptyFolders = await emptyFoldersOnPaths(
    input.workingPath,
    changes.map((change) => change.path),
  )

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

/** Deletes a snapshot's ref, and first the refs of the submodule snapshots it records. */
export async function releaseWorkspaceHandoffSeed(projectPath: string, snapshotRef: string) {
  await releaseRecordedSubmoduleSeeds(projectPath, snapshotRef)
  await requiredGit(
    projectPath,
    ['update-ref', '-d', snapshotRef],
    'Releasing Workspace handoff snapshot',
  )
}
