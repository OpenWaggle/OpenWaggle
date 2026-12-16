import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import {
  describeCleanupBlockedByGeneration,
  preparationPinsCleanup,
} from '../domain/workspace-generation'
import { createLogger } from '../logger'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import { WorkspacePreparationService } from '../ports/workspace-preparation-service'
import { failureCode, failureMessage, isMissingPath } from '../platform/platform-file-errors'

const logger = createLogger('workspace-preparation')

/** Only the authorized project's recorded workspaces may contribute private cleanup state. */
export function listRetainedPreparation(projectPath: string) {
  return Effect.gen(function* () {
    const repository = yield* SessionWorkspaceResourceRepository
    const preparation = yield* WorkspacePreparationService
    const fs = yield* FileSystem.FileSystem
    const candidates = yield* repository.listManagedWorktreeRemovalCandidates()
    const results = yield* Effect.forEach(
      candidates.filter((workspace) => workspace.projectPath === projectPath),
      (workspace) =>
        Effect.gen(function* () {
          const exists = yield* fs.stat(workspace.workingPath).pipe(
            Effect.map((info) => info.type === 'Directory'),
            // Not a folder Git could remove, so there is no cleanup recovery to offer.
            Effect.catchIf(
              (error) => isMissingPath(error) || failureCode(error) === 'ELOOP',
              () => Effect.succeed(false),
            ),
            Effect.mapError((cause) => {
              const reason = failureMessage(cause)
              logger.warn('Could not inspect a retained worktree', {
                workspaceId: workspace.id,
                workspacePath: workspace.workingPath,
                error: reason,
              })
              return new Error(`Could not inspect ${workspace.workingPath}: ${reason}`, { cause })
            }),
          )
          if (!exists) return null
          const scope = {
            workspaceId: workspace.id,
            projectPath,
            workspacePath: workspace.workingPath,
          }
          const state = yield* preparation.read(scope)
          if (!state) return null
          const generation = yield* preparation.inspectWorkspaceGeneration(scope)
          // Without a pinned cleanup, removal goes ahead in any checkout: nothing to recover.
          const mismatch =
            generation.status !== 'current' && preparationPinsCleanup(state.snapshot)
              ? generation
              : null
          if (
            !mismatch &&
            state.cleanup.status !== 'failed' &&
            state.cleanup.status !== 'review-required' &&
            state.cleanup.status !== 'succeeded' &&
            state.cleanup.status !== 'skipped'
          ) {
            return null
          }
          return {
            path: workspace.workingPath,
            preparation: state,
            ...(mismatch
              ? {
                  generationMismatch: true,
                  generationMismatchMessage: describeCleanupBlockedByGeneration(mismatch),
                }
              : {}),
          }
        }),
    )
    return {
      type: 'retained-preparation',
      workspaces: results.filter((state) => state !== null),
    } as const
  })
}
