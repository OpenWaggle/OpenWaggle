import { runGit } from './run-git'
import { applySeed, type SeedApply } from './workspace-handoff-apply'
import { recoverInterruptedApplyUnlocked } from './workspace-handoff-apply-recovery'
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
import type { WorkspaceRole } from './workspace-handoff-submodule-refusal'
import { submoduleLinks } from './workspace-handoff-submodule-state'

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
