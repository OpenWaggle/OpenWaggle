import type { GitWorktreeMutationResult, GitWorktreeRemovePayload } from '@shared/types/git'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import { ActionRunService } from '../ports/action-run-service'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import { invalidateGitStatusCache } from '../services/git-status-cache'
import { prepareWorkspaceRemoval } from './workspace-cleanup'
import { PlatformServicesLive, platformPath } from '../platform/platform-services'
import { failureMessage, isPlatformFailure } from '../platform/platform-file-errors'

function checkoutMissing(directory: string) {
  return FileSystem.FileSystem.use((fs) => fs.stat(directory)).pipe(
    Effect.as(false),
    Effect.catchIf(
      (error) => isPlatformFailure(error, 'NotFound'),
      () => Effect.succeed(true),
    ),
    Effect.mapError((cause) => new Error(failureMessage(cause), { cause })),
  )
}

function filesystemIdentity(candidate: string) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const canonical = yield* fs.realPath(path.resolve(candidate))
    const identity = yield* fs.stat(canonical)
    return Option.match(identity.ino, {
      onNone: () => null,
      onSome: (ino) => `${String(identity.dev)}:${String(ino)}`,
    })
  }).pipe(Effect.orElseSucceed(() => null))
}

/**
 * The Workspace resources of the folder being removed. A resource records its Session's project
 * path, which may be a subfolder or a linked worktree of the repository, while removal runs from
 * another known project of the repository, so the folder alone identifies it.
 */
function findRemovalCandidates(
  workingPath: string,
  candidates: readonly {
    readonly id: string
    readonly projectPath: string
    readonly workingPath: string
  }[],
) {
  return Effect.gen(function* () {
    const path = yield* Path.Path
    const resolvedWorking = path.resolve(workingPath)
    const workingIdentity = yield* filesystemIdentity(resolvedWorking)
    const matches = yield* Effect.forEach(
      candidates,
      (candidate) =>
        candidate.workingPath === resolvedWorking
          ? Effect.succeed(candidate)
          : workingIdentity === null
            ? Effect.succeed(undefined)
            : Effect.map(filesystemIdentity(candidate.workingPath), (identity) =>
                identity === workingIdentity ? candidate : undefined,
              ),
      { concurrency: 'unbounded' },
    )
    return matches.filter((candidate) => candidate !== undefined)
  })
}

/**
 * Several Workspaces in one folder (different projects' Sessions share it): one admission can
 * fence only one of them, so a Run could start through another while the folder is deleted.
 */
const SHARED_WORKTREE_REMOVAL = {
  ok: false,
  code: 'workspace-bound',
  message:
    'Sessions of more than one project use this worktree. Remove it from Git once none of them needs it.',
} satisfies GitWorktreeMutationResult

function unavailableRemoval(options: { readonly admitArchivedBindings?: boolean }) {
  return {
    ok: false,
    code: 'workspace-bound',
    message: options.admitArchivedBindings
      ? 'A Session that is not archived, or has a Run, works in this worktree, or its Workspace is changing.'
      : 'This managed worktree is bound to a Session or is changing Workspace state.',
  } satisfies GitWorktreeMutationResult
}

export function removePreparedWorktree<E, R>(
  projectPath: string,
  payload: GitWorktreeRemovePayload,
  remove: Effect.Effect<GitWorktreeMutationResult, E, R>,
  options: {
    readonly retryFailed: boolean
    readonly actionFenceHeld?: boolean
    readonly validateRemoval?: Effect.Effect<GitWorktreeMutationResult>
    /** Settings removal: archived, idle Sessions keep their binding (ADR 0060). */
    readonly admitArchivedBindings?: boolean
  },
) {
  const path = platformPath()
  return Effect.gen(function* () {
    const workspaces = yield* SessionWorkspaceResourceRepository
    const actions = yield* ActionRunService
    const candidates = yield* workspaces.listManagedWorktreeRemovalCandidates()
    const matches = yield* findRemovalCandidates(payload.path, candidates).pipe(
      Effect.provide(PlatformServicesLive),
    )
    if (matches.length > 1) return SHARED_WORKTREE_REMOVAL
    const candidate = matches[0]
    const workspaceId = candidate?.id ?? `worktree-removal:${globalThis.crypto.randomUUID()}`
    const operation = Effect.uninterruptible(
      Effect.acquireUseRelease(
        workspaces.admitManagedWorktreeRemoval({
          ...(candidate ? { resourceId: candidate.id } : {}),
          reservationId: workspaceId,
          projectPath: path.resolve(projectPath),
          workingPath: path.resolve(payload.path),
          ...(options.admitArchivedBindings ? { admitArchivedBindings: true } : {}),
        }),
        (admission) =>
          Effect.gen(function* () {
            if (admission.status === 'unavailable') return unavailableRemoval(options)
            const missing = yield* checkoutMissing(payload.path).pipe(
              Effect.provide(PlatformServicesLive),
            )
            if (!missing && options.validateRemoval) {
              const validation = yield* options.validateRemoval
              if (!validation.ok) return validation
            }
            const blocked = missing
              ? yield* actions.stopWorkspaceRuns(admission.resourceId).pipe(Effect.as(null))
              : yield* prepareWorkspaceRemoval(
                  {
                    workspaceId: admission.resourceId,
                    projectPath: candidate?.projectPath ?? path.resolve(projectPath),
                    workspacePath: candidate?.workingPath ?? path.resolve(payload.path),
                  },
                  { ...options, ...(payload.skipCleanup ? { skipCleanup: true } : {}) },
                )
            if (blocked) return blocked
            // Cleanup can create files or lock the checkout after the first preflight.
            if (!missing && options.validateRemoval) {
              const validation = yield* options.validateRemoval
              if (!validation.ok) return validation
            }
            return yield* remove
          }),
        (admission, exit) =>
          admission.status === 'unavailable'
            ? Effect.void
            : workspaces
                .finalizeManagedWorktreeRemoval({
                  resourceId: admission.resourceId,
                  createdReservation: admission.createdReservation,
                  removed:
                    Exit.isSuccess(exit) && (exit.value.ok || exit.value.code === 'not-found'),
                })
                .pipe(Effect.andThen(actions.cleanupDeletedWorkspaces), Effect.orDie),
      ),
    )
    const result = yield* options.actionFenceHeld
      ? operation
      : actions.withWorkspaceMutation(workspaceId, operation)
    if (result.ok) {
      invalidateGitStatusCache(payload.path)
      invalidateGitStatusCache(projectPath)
    }
    return result
  })
}

/**
 * Forgets the managed worktree's Workspace and leaves its folder exactly as it is: no cleanup
 * command, no Git, nothing removed. For a deleted Session whose project folder no longer exists
 * (#634), where Git cannot vouch for the worktree. Runs in that Workspace are stopped first, as a
 * removal stops them. Answers false when the Host refuses, as it refuses a removal: the Workspace
 * is changing, or a Session still works in it.
 */
export function forgetPreparedWorktree(
  projectPath: string,
  workingPath: string,
  options: { readonly actionFenceHeld: boolean },
) {
  const path = platformPath()
  return Effect.gen(function* () {
    const workspaces = yield* SessionWorkspaceResourceRepository
    const actions = yield* ActionRunService
    const candidates = yield* workspaces.listManagedWorktreeRemovalCandidates()
    const matches = yield* findRemovalCandidates(workingPath, candidates).pipe(
      Effect.provide(PlatformServicesLive),
    )
    if (matches.length > 1) return false
    const candidate = matches[0]
    const workspaceId = candidate?.id ?? `worktree-removal:${globalThis.crypto.randomUUID()}`
    const operation = Effect.uninterruptible(
      Effect.acquireUseRelease(
        workspaces.admitManagedWorktreeRemoval({
          ...(candidate ? { resourceId: candidate.id } : {}),
          reservationId: workspaceId,
          projectPath: path.resolve(projectPath),
          workingPath: path.resolve(workingPath),
        }),
        (admission) =>
          admission.status === 'unavailable'
            ? Effect.succeed(false)
            : actions.stopWorkspaceRuns(admission.resourceId).pipe(Effect.as(true)),
        (admission, exit) =>
          admission.status === 'unavailable'
            ? Effect.void
            : workspaces
                .finalizeManagedWorktreeRemoval({
                  resourceId: admission.resourceId,
                  createdReservation: admission.createdReservation,
                  removed: Exit.isSuccess(exit) && exit.value,
                })
                .pipe(Effect.andThen(actions.cleanupDeletedWorkspaces), Effect.orDie),
      ),
    )
    return yield* options.actionFenceHeld
      ? operation
      : actions.withWorkspaceMutation(workspaceId, operation)
  })
}
