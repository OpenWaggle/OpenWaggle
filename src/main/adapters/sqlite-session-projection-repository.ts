import {
  forgetPreparedWorktree,
  removePreparedWorktree,
} from '../application/prepared-worktree-removal'
import { hostWorktreeInventoryCache } from '../application/worktree-inventory-background'
import { osShell } from '../host-shell/os-shell'
import type { ActionRunServiceShape } from '../ports/action-run-service'
import { ActionRunService } from '../ports/action-run-service'
import {
  SessionTranscriptFiles,
  type SessionTranscriptLocation,
} from '../ports/session-transcript-files'
import type { SessionWorkspaceResourceRepositoryShape } from '../ports/session-workspace-resource-repository'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import type { WorkspacePreparationServiceShape } from '../ports/workspace-preparation-service'
import { WorkspacePreparationService } from '../ports/workspace-preparation-service'
import {
  GIT_LOCAL_MUTATION_CHILD_LIMIT_MS,
  runBoundedGitMutation,
} from '../services/git/git-mutation-bounds'
import type { UnusedHandoffSeed } from '../store/session-details/session-row-deletion'
import { holdKeptWorktreeNotice } from '../session-host/kept-worktree-notices'
import { getLiveWorktreeSpaceService } from './filesystem-worktree-space-service'
import { loadWorkspaceHandoff } from './git/workspace-handoff-module'
import { removeGitWorktree, validateGitWorktreeRemoval } from './git/worktree'
/**
 * SQLite adapter for the SessionProjectionRepository port.
 *
 * Wraps the current session-backed UI projection store in Effect
 * values and provides a Layer that satisfies the SessionProjectionRepository tag.
 * Follows the same dynamic-import pattern as SettingsService.Live to defer
 * module-level side effects until runtime initialization.
 */

import { Effect, Layer } from 'effect'
import { sessionTreeReferencesWorktreeVisualization } from '../application/worktree-visualization-retention'
import { SessionProjectionRepositoryError } from '../errors'
import { createLogger } from '../logger'
import {
  SessionProjectionRepository,
  type SessionProjectionRepositoryShape,
} from '../ports/session-projection-repository'
import {
  archiveSessionWorkspace,
  createSessionProjectionDeletionMethods,
} from './sqlite-session-projection-deletion'

type RepoOperation =
  | 'get'
  | 'getOptional'
  | 'list'
  | 'listDetails'
  | 'create'
  | 'delete'
  | 'archive'
  | 'unarchive'
  | 'listArchived'
  | 'updateTitle'
  | 'assignProvisionalTitle'
  | 'setWorktreePlan'
  | 'resetWorktreeSetup'
  | 'setAuthorizationMode'
  | 'listTurnCheckpoints'
  | 'getTurnDiff'
  | 'getTurnDiffFiles'
  | 'listTurnDiffFiles'
  | 'setTurnCheckpointAnchor'
  | 'listPinnedSessions'
  | 'pinSession'
  | 'unpinSession'
  | 'movePinnedSession'

const logger = createLogger('sqlite-session-projection')

function repoOp<A>(operation: RepoOperation, thunk: () => Promise<A>) {
  return Effect.tryPromise({
    try: thunk,
    catch: (cause: unknown) => new SessionProjectionRepositoryError({ operation, cause }),
  })
}

function createPreparedWorktreeRemover({
  actions,
  preparation,
  workspaces,
}: {
  readonly actions: ActionRunServiceShape
  readonly preparation: WorkspacePreparationServiceShape
  readonly workspaces: SessionWorkspaceResourceRepositoryShape
}) {
  return (
    projectPath: string,
    payload: Parameters<typeof removeGitWorktree>[1],
    recovering: boolean,
  ) =>
    Effect.runPromise(
      removePreparedWorktree(
        projectPath,
        payload,
        Effect.tryPromise({
          try: () => removeGitWorktree(projectPath, payload),
          catch: (error) => new Error('Worktree removal failed.', { cause: error }),
        }),
        {
          retryFailed: !recovering,
          actionFenceHeld: !recovering,
          validateRemoval: Effect.promise(() => validateGitWorktreeRemoval(projectPath, payload)),
        },
      ).pipe(
        Effect.tap((result) =>
          result.ok
            ? getLiveWorktreeSpaceService()
                .forget(payload.path)
                .pipe(
                  Effect.tap(() =>
                    Effect.sync(() => hostWorktreeInventoryCache.noteWorktreeRemoved(payload.path)),
                  ),
                )
            : Effect.void,
        ),
        Effect.provideService(ActionRunService, actions),
        Effect.provideService(WorkspacePreparationService, preparation),
        Effect.provideService(SessionWorkspaceResourceRepository, workspaces),
      ),
    )
}

/**
 * What a deletion does with a managed worktree: removes it as Settings would, or, when its project
 * folder is gone, forgets its Workspace and keeps the folder, held for a window to name (#634).
 */
function preparedWorktreeDeletion(services: {
  readonly actions: ActionRunServiceShape
  readonly preparation: WorkspacePreparationServiceShape
  readonly workspaces: SessionWorkspaceResourceRepositoryShape
}) {
  return {
    removeWorktree: createPreparedWorktreeRemover(services),
    forgetWorktree: (projectPath: string, worktreePath: string, recovering: boolean) =>
      Effect.runPromise(
        forgetPreparedWorktree(projectPath, worktreePath, { actionFenceHeld: !recovering }).pipe(
          Effect.provideService(ActionRunService, services.actions),
          Effect.provideService(SessionWorkspaceResourceRepository, services.workspaces),
        ),
      ),
    holdKeptWorktreeNotice,
  }
}

/**
 * Releases the handoff snapshots that deleted planned worktrees were to start from, as a handoff
 * that is called off releases its own: their rows were all that named them. It never rejects. The
 * rows are deleted by then, so a snapshot that cannot be released is logged and left in the
 * repository, where it is a ref under `refs/openwaggle/workspace-handoffs/` that nothing reads.
 *
 * It takes no mutation lock, so its Git is bounded here as a local mutation's is: each child is
 * stopped after the limit, or a grace after the Host starts draining. Unbounded, a Git that waits
 * (a hook, a project folder that does not answer) held the deletion or the Host's recovery.
 */
async function releaseUnusedHandoffSeeds(seeds: readonly UnusedHandoffSeed[]) {
  await Promise.all(
    seeds.map(async (seed) => {
      try {
        const handoff = await loadWorkspaceHandoff()
        await runBoundedGitMutation(GIT_LOCAL_MUTATION_CHILD_LIMIT_MS, () =>
          handoff.releaseWorkspaceHandoffSeed(seed.projectPath, seed.snapshotRef),
        )
      } catch (error) {
        logger.warn(
          'Could not release the handoff snapshot of a planned worktree that was deleted',
          { projectPath: seed.projectPath, snapshotRef: seed.snapshotRef, error: String(error) },
        )
      }
    }),
  )
}

/** Moves a deleted Chat's folder to the Trash through the Host shell (ADR 0090), as a workspace entry is. */
async function trashChatFolder(folderPath: string) {
  await osShell.trashItem(folderPath)
}

export const SqliteSessionProjectionRepositoryLive = Effect.gen(function* () {
  const actions = yield* ActionRunService
  const preparation = yield* WorkspacePreparationService
  const workspaces = yield* SessionWorkspaceResourceRepository
  const transcriptFiles = yield* SessionTranscriptFiles
  return yield* Effect.promise(async () => {
    const [store, turnCheckpoints, worktreePrune, checkpointRefs, pinnedSessions] =
      await Promise.all([
        import('../store/session-details'),
        import('../store/turn-checkpoints'),
        import('../services/git/session-worktree-prune'),
        import('./git/turn-checkpoint-refs'),
        import('../store/pinned-sessions'),
      ])
    const { pruneSessionWorktree } = worktreePrune
    const { deleteSessionTurnCheckpointRefs, restoreSessionTurnCheckpointRefs } = checkpointRefs
    const deletion = {
      store,
      ...preparedWorktreeDeletion({ actions, preparation, workspaces }),
      releaseHandoffSeeds: releaseUnusedHandoffSeeds,
      pruneSessionWorktree,
      deleteCheckpointRefs: deleteSessionTurnCheckpointRefs,
      restoreCheckpointRefs: restoreSessionTurnCheckpointRefs,
      listTranscriptFiles: (location: SessionTranscriptLocation) =>
        Effect.runPromise(transcriptFiles.listTranscriptFiles(location)),
      trashChatFolder,
    }

    async function archiveWorkspaceUnlessVisualizationRetained(
      id: Parameters<typeof store.getSessionDetail>[0],
    ) {
      const session = await store.getSessionDetail(id)
      if (!session) return
      if (session.worktreePath) {
        const tree = await import('../store/sessions/session-tree').then(({ getSessionTree }) =>
          getSessionTree(id),
        )
        if (tree && sessionTreeReferencesWorktreeVisualization(tree, session.worktreePath)) {
          return
        }
      }
      await archiveSessionWorkspace(deletion, id)
    }

    return Layer.succeed(
      SessionProjectionRepository,
      SessionProjectionRepository.of({
        get: (id, read) =>
          Effect.tryPromise({
            try: () => store.getSessionDetail(id, read),
            catch: (cause) => new SessionProjectionRepositoryError({ operation: 'get', cause }),
          }).pipe(
            Effect.flatMap((session) =>
              session
                ? Effect.succeed(session)
                : Effect.fail(
                    new SessionProjectionRepositoryError({
                      operation: 'get',
                      cause: `Session projection ${id} not found`,
                    }),
                  ),
            ),
          ),

        getOptional: (id, read) => repoOp('getOptional', () => store.getSessionDetail(id, read)),

        list: (limit) => repoOp('list', () => store.listSessionSummaries(limit)),

        listDetails: (limit, offset) =>
          repoOp('listDetails', () => store.listSessionDetails(limit, offset)),

        create: (input) => repoOp('create', () => store.createSession(input)),

        ...createSessionProjectionDeletionMethods(deletion),

        archive: (id) =>
          repoOp('archive', async () => {
            // Reversible, so the session's Turn history has to survive it.
            await archiveWorkspaceUnlessVisualizationRetained(id)
            return store.archiveSession(id)
          }),

        unarchive: (id) => repoOp('unarchive', () => store.unarchiveSession(id)),

        listArchived: () => repoOp('listArchived', () => store.listArchivedSessions()),

        updateTitle: (id, title) =>
          repoOp('updateTitle', () => store.updateSessionTitle(id, title)),

        assignProvisionalTitle: (id, title) =>
          repoOp('assignProvisionalTitle', () => store.assignProvisionalSessionTitle(id, title)),

        setWorktreePlan: (id, plan) =>
          repoOp('setWorktreePlan', () =>
            store.setSessionWorktreePlan(
              id,
              plan.workspaceKind,
              plan.baseRef,
              plan.startFromOrigin,
            ),
          ),

        resetWorktreeSetup: (id, worktreePath) =>
          repoOp('resetWorktreeSetup', async () => {
            const pending = await store.resetRecordedSessionWorktreeSetup(id, worktreePath)
            if (!pending) {
              throw new Error('The Session does not own this recorded worktree path.')
            }
          }),

        setAuthorizationMode: (id, mode) =>
          repoOp('setAuthorizationMode', () => store.setSessionAuthorizationMode(id, mode)),

        listTurnCheckpoints: (id) =>
          repoOp('listTurnCheckpoints', () => turnCheckpoints.listTurnCheckpoints(id)),

        getTurnDiff: (id, turnId) =>
          repoOp('getTurnDiff', () => turnCheckpoints.getTurnDiff(id, turnId)),

        getTurnDiffFiles: (id, turnId) =>
          repoOp('getTurnDiffFiles', () => turnCheckpoints.getTurnDiffFiles(id, turnId)),

        listTurnDiffFiles: (id, turnIds) =>
          repoOp('listTurnDiffFiles', () => turnCheckpoints.listTurnDiffFiles(id, turnIds)),

        setTurnCheckpointAnchor: (id, turnId, anchorNodeId) =>
          repoOp('setTurnCheckpointAnchor', () =>
            turnCheckpoints.setTurnCheckpointAnchor(id, turnId, anchorNodeId),
          ),

        listPinnedSessions: () =>
          repoOp('listPinnedSessions', () => pinnedSessions.listPinnedSessions()),

        pinSession: (id) => repoOp('pinSession', () => pinnedSessions.pinSession(id)),

        unpinSession: (id) => repoOp('unpinSession', () => pinnedSessions.unpinSession(id)),

        movePinnedSession: (move) =>
          repoOp('movePinnedSession', () => pinnedSessions.movePinnedSession(move)),
      } satisfies SessionProjectionRepositoryShape),
    )
  })
}).pipe(Layer.unwrap)
