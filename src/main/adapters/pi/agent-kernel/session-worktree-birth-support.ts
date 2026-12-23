import type { GitWorktreeCreatePayload } from '@shared/types/git'
import type { SessionDetail } from '@shared/types/session'
import { runPlatformEffect } from '../../../platform/platform-services'
import { resolveWorkspaceWorktreePath } from '../../../services/git/session-worktree-path'
import type { BoundWorkspaceResource } from '../../../store/session-details'
import { runGit } from '../../git/run-git'
import { createGitWorktree } from '../../git/worktree'
import { ensureSessionWorktreeLocked } from '../../git/worktree-session-lock'
import { loadWorkspaceHandoff } from '../../git/workspace-handoff-module'
import { pathExists } from '../pi-file-info'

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

/** Whether something is at `folder`; any failure to tell reads as nothing there. */
export function folderIsThere(folder: string) {
  return runPlatformEffect(pathExists(folder))
}

/** Whether `candidatePath` is there and is a worktree of the repository at `repositoryPath`. */
export async function isLiveWorktreeOf(repositoryPath: string, candidatePath: string) {
  return (
    (await folderIsThere(candidatePath)) &&
    (await keepsSessionWorktree(repositoryPath, candidatePath))
  )
}

/**
 * Whether the path is a worktree of the repository a Session can run in. One that is gets
 * OpenWaggle's Session lock when it has none, so a worktree made before OpenWaggle locked them is
 * locked on its next Run.
 */
export async function keepsSessionWorktree(repositoryPath: string, candidatePath: string) {
  if (!(await isWorktreeOf(repositoryPath, candidatePath))) return false
  await ensureSessionWorktreeLocked(repositoryPath, candidatePath)
  return true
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
  await (
    await loadWorkspaceHandoff()
  ).applyWorkspaceHandoffSeed({
    projectPath: primaryPath,
    workingPath,
    sourceHead: workspace.handoffSeedBaseRef,
    snapshotRef: workspace.handoffSeedRef,
  })
}

/**
 * Makes the worktree a Session is born in. With a handoff waiting for it, the checkout downloads
 * no LFS file (the target holds what its source holds). Whether the add made the branch is read
 * under the mutation lock, as the add decides it: a refused handoff removes only a branch the
 * birth made, and one that appeared while the birth waited for the lock is not.
 */
export async function createWorktreeFor(
  workspace: BoundWorkspaceResource,
  primaryPath: string,
  payload: GitWorktreeCreatePayload,
  signal?: AbortSignal,
) {
  let createdBranch = false
  const result = await createGitWorktree(primaryPath, payload, {
    ...(signal ? { signal } : {}),
    withoutLfsDownloads: workspace.handoffSeedState === 'pending',
    onBranch: (created) => {
      createdBranch = created
    },
  })
  return { createdBranch, result }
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
  await (
    await loadWorkspaceHandoff()
  ).applyHandoffToNewWorktree({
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
  await (
    await loadWorkspaceHandoff()
  ).releaseWorkspaceHandoffSeed(primaryPath, workspace.handoffSeedRef)
}
