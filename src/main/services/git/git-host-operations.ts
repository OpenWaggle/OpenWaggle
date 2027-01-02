import { pathExists } from '../../adapters/git/platform-files'
import { GIT_CACHE } from '@shared/constants/time'
import type {
  GitBranchCheckoutPayload,
  GitDiffResult,
  GitBranchCreatePayload,
  GitBranchMutationResult,
  GitWorkingTreeMutatePayload,
  SessionWorktreeCheck,
} from '@shared/types/git'
import * as Effect from 'effect/Effect'
import {
  getOrLoadCachedGitStatus,
  invalidateGitStatusCache,
  subscribeGitStatusInvalidation,
} from '../git-status-cache'
import { readGitBranchList } from './branch-list-cache'
import { checkoutGitBranch, createGitBranch, validateGitBranchName } from './branch-mutations'
import {
  boundGitMutation,
  boundGitRead,
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  GIT_LOCAL_MUTATION_WAIT_LIMIT_MS,
} from './git-mutation-bounds'
import { refusedGitMutation, withGitMutationLock } from './mutation-lock'
import { joinPendingGitRead, type PendingGitRead } from './pending-read'
import { getGitAllChangesDiff } from './status-untracked-stats'
import { getGitBranchDiff, getGitDiff, getGitStatus } from './status-service'
import { invalidateVcsStatus, readLocalVcsStatus, readRemoteVcsStatus } from './vcs-status-cache'
import { mutateWorkingTreeItem } from './working-tree-item-mutations'
import { stageAllGitChanges } from './working-tree-service'
import { isWarmPoolWorktreePath } from './session-worktree-path'
import { listGitWorktrees } from './worktree-service'

/*
 * The Git reads and mutations the Session Host answers for a client (ADR 0079). Each mutation
 * holds the repository's mutation lock and, once started, runs to the end even if the client goes
 * away: interrupting it would release the lock while Git still runs.
 */

const pendingDiffs = new Map<string, PendingGitRead<GitDiffResult>>()

/**
 * Joins a working-tree diff read of `projectPath` that is already running, as branch lists do:
 * every panel refresh (turn end, window focus, a Host change broadcast) asks for the whole diff,
 * about six Git processes. A read that ended is never reused, and a change the Host made drops
 * the running one, so the next read starts afresh.
 */
export function readCoalescedWorkingTreeDiff(
  projectPath: string,
  load: () => Promise<GitDiffResult>,
) {
  const existing = joinPendingGitRead(pendingDiffs.get(projectPath))
  if (existing) return existing
  const pending = Promise.resolve().then(load)
  pendingDiffs.set(projectPath, { promise: pending, startedAt: Date.now() })
  const clear = () => {
    if (pendingDiffs.get(projectPath)?.promise === pending) pendingDiffs.delete(projectPath)
  }
  void pending.then(clear, clear)
  return pending
}

subscribeGitStatusInvalidation(() => pendingDiffs.clear())

export function readGitStatus(projectPath: string) {
  return Effect.promise(() =>
    getOrLoadCachedGitStatus(projectPath, GIT_CACHE.STATUS_TTL_MS, () =>
      boundGitRead(() => getGitStatus(projectPath)),
    ),
  )
}

export function readGitDiff(projectPath: string) {
  return Effect.promise(() =>
    readCoalescedWorkingTreeDiff(projectPath, () => boundGitRead(() => getGitDiff(projectPath))),
  )
}

export function readGitBranchDiff(projectPath: string, baseRef: string) {
  return Effect.promise(() => boundGitRead(() => getGitBranchDiff(projectPath, baseRef)))
}

export function readGitAllChangesDiff(projectPath: string, baseRef: string) {
  return Effect.promise(() => boundGitRead(() => getGitAllChangesDiff(projectPath, baseRef)))
}

export function listGitBranchesCached(projectPath: string) {
  return Effect.promise(() => boundGitRead(() => readGitBranchList(projectPath)))
}

export function validateBranchName(projectPath: string, name: string) {
  return Effect.promise(() => boundGitRead(() => validateGitBranchName(projectPath, name)))
}

function mutateBranch<TPayload>(
  workingPath: string,
  payload: TPayload,
  run: (projectPath: string, payload: TPayload) => Promise<GitBranchMutationResult>,
) {
  return withGitMutationLock(
    workingPath,
    Effect.promise(async () => {
      const result = await boundGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () =>
        run(workingPath, payload),
      )
      // A checkout or branch creation moves the working tree's HEAD, so both caches over it are
      // stale.
      if (result.ok) {
        invalidateGitStatusCache(workingPath)
        invalidateVcsStatus(workingPath)
      }
      return result
    }),
    { refused: refusedGitMutation, waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS },
  ).pipe(Effect.uninterruptible)
}

export function checkoutBranch(workingPath: string, payload: GitBranchCheckoutPayload) {
  return mutateBranch(workingPath, payload, checkoutGitBranch)
}

export function createBranch(workingPath: string, payload: GitBranchCreatePayload) {
  return mutateBranch(workingPath, payload, createGitBranch)
}

export function stageAll(projectPath: string) {
  return withGitMutationLock(
    projectPath,
    Effect.promise(async () => {
      const result = await boundGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () =>
        stageAllGitChanges(projectPath),
      )
      // Scoped to the tree we mutated: a global invalidation made every other session's panel
      // re-run a full diff for a change that did not touch it.
      invalidateGitStatusCache(projectPath)
      invalidateVcsStatus(projectPath)
      return result
    }),
    { refused: refusedGitMutation, waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS },
  ).pipe(Effect.uninterruptible)
}

export function mutateWorkingTree(projectPath: string, payload: GitWorkingTreeMutatePayload) {
  return withGitMutationLock(
    projectPath,
    Effect.promise(async () => {
      const result = await boundGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () =>
        mutateWorkingTreeItem(projectPath, payload),
      )
      invalidateGitStatusCache(projectPath)
      invalidateVcsStatus(projectPath)
      return result
    }),
    { refused: refusedGitMutation, waitLimitMs: GIT_LOCAL_MUTATION_WAIT_LIMIT_MS },
  ).pipe(Effect.uninterruptible)
}

export function listWorktrees(projectPath: string) {
  return Effect.promise(() =>
    boundGitRead(async () => {
      const listed = await listGitWorktrees(projectPath)
      return {
        worktrees: listed.worktrees.filter((wt) => !isWarmPoolWorktreePath(wt.path)),
      }
    }),
  )
}

/*
 * Existence check for a session's recorded worktree. Read-only and cheap, so the composer can gate
 * a send on it: a worktree that vanished must stop the send and let the user choose, not hand the
 * agent a fresh empty tree.
 */
export function checkWorktree(rawPath: unknown) {
  return Effect.promise(async () => {
    const worktreePath = typeof rawPath === 'string' ? rawPath.trim() : ''
    if (worktreePath.length === 0) {
      return { exists: false, recorded: false } satisfies SessionWorktreeCheck
    }
    return { exists: await pathExists(worktreePath), recorded: true } satisfies SessionWorktreeCheck
  })
}

export function readLocalVcs(projectPath: string) {
  return Effect.promise(() => boundGitRead(() => readLocalVcsStatus(projectPath)))
}

export function readRemoteVcs(projectPath: string) {
  return Effect.promise(() => boundGitRead(() => readRemoteVcsStatus(projectPath)))
}
