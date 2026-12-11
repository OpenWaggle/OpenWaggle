import type { GitWorktreeCreatePayload } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import { resolveWorkspaceWorktreePath } from '../../../services/git/session-worktree-path'
import type { BoundWorkspaceResource } from '../../../store/session-details'
import { runGit } from '../../git/run-git'
import { createGitWorktree } from '../../git/worktree'
import { applyHandoffToNewWorktree, hasBranch } from '../../git/worktree-handoff-birth'
import {
  applyWorkspaceHandoffSeed,
  releaseWorkspaceHandoffSeed,
} from '../../git/workspace-handoff-snapshot'

export function fallbackWorkspace(session: SessionDetail, primaryPath: string) {
  const sessionId = String(session.id)
  return {
    id: sessionId,
    projectPath: primaryPath,
    kind: 'managed-worktree',
    workingPath: session.worktreePath ?? resolveWorkspaceWorktreePath(primaryPath, sessionId),
    lifecycleState: session.worktreePath ? 'ready' : 'pending',
    worktreeBranch: null,
    worktreeBaseRef: session.worktreeBaseRef ?? null,
    worktreeStartFromOrigin: session.worktreeStartFromOrigin === true,
    handoffSeedRef: null,
    handoffSeedBaseRef: null,
    handoffSeedState: 'none',
  } satisfies BoundWorkspaceResource
}

/** Throws for a Workspace no Run may be born in: it is gone, broken, or being removed. */
export function requireBirthableWorkspace(workspace: BoundWorkspaceResource) {
  if (
    workspace.lifecycleState !== 'missing' &&
    workspace.lifecycleState !== 'failed' &&
    workspace.lifecycleState !== 'releasing'
  ) {
    return
  }
  throw new Error(
    `This session's Workspace is ${workspace.lifecycleState}. Repair it or hand the Session to another Workspace.`,
  )
}

export async function isWorktreeOf(repositoryPath: string, candidatePath: string) {
  const [candidate, primary] = await Promise.all([
    runGit(candidatePath, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
    runGit(repositoryPath, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
  ])
  if (candidate.code !== 0 || primary.code !== 0) return false
  return candidate.stdout.trim() !== '' && candidate.stdout.trim() === primary.stdout.trim()
}

export async function applyPendingHandoffSeed(
  primaryPath: string,
  workingPath: string,
  workspace: BoundWorkspaceResource,
) {
  if (
    workspace.handoffSeedState !== 'pending' ||
    !workspace.handoffSeedRef ||
    !workspace.handoffSeedBaseRef
  ) {
    return
  }
  await applyWorkspaceHandoffSeed({
    projectPath: primaryPath,
    workingPath,
    sourceHead: workspace.handoffSeedBaseRef,
    snapshotRef: workspace.handoffSeedRef,
  })
}

/**
 * Makes the worktree a Session is born in. With a handoff waiting for it, the checkout downloads
 * no LFS file (the target holds what its source holds), and whether the branch was there is read
 * first: afterwards it is there either way, and a refused handoff removes only a branch the birth
 * made.
 */
export function createWorktreeFor(
  workspace: BoundWorkspaceResource,
  primaryPath: string,
  payload: GitWorktreeCreatePayload,
  signal?: AbortSignal,
) {
  const seeded = workspace.handoffSeedState === 'pending'
  const hadBranch = seeded ? hasBranch(primaryPath, payload.branch) : Promise.resolve(true)
  return hadBranch.then(async (had) => ({
    createdBranch: !had,
    result: await createGitWorktree(primaryPath, payload, {
      ...(signal ? { signal } : {}),
      withoutLfsDownloads: seeded,
    }),
  }))
}

/**
 * The same for a worktree the birth has just made: when the apply is refused, the worktree is
 * removed again while it holds only what the handoff wrote, and the refusal says so.
 */
export async function applyPendingHandoffSeedToNewWorktree(
  born: {
    readonly primaryPath: string
    readonly worktreePath: string
    readonly branch: string
    readonly createdBranch: boolean
  },
  workspace: BoundWorkspaceResource,
) {
  if (
    workspace.handoffSeedState !== 'pending' ||
    !workspace.handoffSeedRef ||
    !workspace.handoffSeedBaseRef
  ) {
    return
  }
  await applyHandoffToNewWorktree({
    projectPath: born.primaryPath,
    worktreePath: born.worktreePath,
    branch: born.branch,
    createdBranch: born.createdBranch,
    sourceHead: workspace.handoffSeedBaseRef,
    snapshotRef: workspace.handoffSeedRef,
  })
}

export async function releaseAppliedHandoffSeed(
  primaryPath: string,
  workspace: BoundWorkspaceResource,
) {
  if (workspace.handoffSeedState !== 'pending' || !workspace.handoffSeedRef) return
  await releaseWorkspaceHandoffSeed(primaryPath, workspace.handoffSeedRef)
}
