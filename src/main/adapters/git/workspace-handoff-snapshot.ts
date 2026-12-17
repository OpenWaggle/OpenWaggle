import { lfsObjectsOfIncomingHandoff } from './workspace-handoff-submodule-lfs-objects'
import { namedWorkspace } from './workspace-handoff-submodule-refusal'
import { runGit } from './run-git'
import { applySeed, type SeedApply } from './workspace-handoff-apply'
import { recoverInterruptedApplyUnlocked } from './workspace-handoff-apply-recovery'
import { emptyFoldersOnPaths } from './workspace-handoff-empty-folders'
import { snapshotCommits } from './workspace-handoff-file-bytes'
import {
  requiredGit,
  sameTrees,
  SNAPSHOT_WORKTREE_SUBJECT,
  snapshotTrees,
  type Trees,
  workspaceTrees,
  ZERO_OBJECT_ID,
} from './workspace-handoff-git'
import { snapshotMessage, type SubmoduleEntry } from './workspace-handoff-manifest'
import { asGitMutation } from './workspace-handoff-mutation'
import { planSubmoduleCarries, submodulesCarried } from './workspace-handoff-submodule-carry'
import {
  captureSubmoduleSeeds,
  releaseRecordedSubmoduleSeeds,
  releaseSubmoduleSeeds,
} from './workspace-handoff-submodule-capture'
import { submoduleLinks } from './workspace-handoff-submodule-state'
import { treeChanges } from './workspace-handoff-tree-files'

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
  /**
   * The snapshot that is about to be applied here, when this Workspace is a handoff's target and
   * is captured so that the handoff can be rolled back.
   */
  readonly incoming?: string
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
  const role = input.incoming === undefined ? 'source' : 'target'
  const trees = await workspaceTrees(input.workingPath, {
    around: await namedWorkspace(role, input.workingPath),
  })
  const submodules = await captureSubmoduleSeeds({
    workingPath: input.workingPath,
    workspaceId: input.workspaceId,
    role,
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
  readonly incoming?: string
}) {
  // Git knows no folder that holds nothing, so no tree of this snapshot has the ones the
  // incoming handoff will write into. The rollback makes again the ones its patches remove.
  const emptyFolders =
    input.incoming === undefined
      ? []
      : await emptyFoldersOnPaths(
          input.workingPath,
          (await treeChanges(input.projectPath, `${input.incoming}^^`, input.incoming)).map(
            (change) => change.path,
          ),
        )
  // Nor does a tree have the bytes the handoff copies into a submodule's repository here.
  const lfsObjects =
    input.incoming === undefined
      ? []
      : await lfsObjectsOfIncomingHandoff({ ...input, incoming: input.incoming })
  const worktreeCommit = await snapshotCommits({
    workingPath: input.workingPath,
    head: input.sourceHead,
    trees: input.trees,
    message: snapshotMessage(SNAPSHOT_WORKTREE_SUBJECT, {
      checkout: input.workingPath,
      submodules: input.submodules,
      emptyFolders,
      lfsObjects,
    }),
    label: 'Workspace',
    named: {
      workspace: await namedWorkspace(
        input.incoming === undefined ? 'source' : 'target',
        input.workingPath,
      ),
      within: '',
    },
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

/**
 * Brings a checkout at the snapshot's HEAD to the snapshot, or refuses and leaves it as it was.
 * The apply and the undo of a refused one run as one Git mutation of the repository.
 */
export async function applyWorkspaceHandoffSeed(input: SeedApply) {
  await asGitMutation(input.workingPath, () => applySeed(input))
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
