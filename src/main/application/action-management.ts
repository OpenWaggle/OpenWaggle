import { match } from '@diegogbrisa/ts-match'
import { SESSION_FOLDER_MISSING_CODE } from '@shared/domain/session-worktree-messages'
import { decodeUnknownOrThrow } from '@shared/schema'
import { actionManagementRequestSchema } from '@shared/schemas/action-management'
import type { ActionManagementScope } from '@shared/types/action-management'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { ActionCatalogService } from '../ports/action-catalog-service'
import { ActionRunService, type ActionRunWorkspace } from '../ports/action-run-service'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import { WorkspaceProjectAuthorization } from '../ports/workspace-project-authorization'
import {
  isMissingPathError,
  missingSessionFolderSentence,
} from '../services/git/missing-session-folder'
import { validateRequiredProjectPath } from '../utils/project-path-validation'
import { listRetainedPreparation } from './retained-workspace-preparation'
import { manageWorkspacePreparation } from './workspace-preparation-management'
import { listWorktreeUsage, previewWorktreeRemoval } from './worktree-usage'

export function resolveActionManagementWorkspace(scope: ActionManagementScope) {
  return Effect.gen(function* () {
    const authorization = yield* WorkspaceProjectAuthorization
    const projectPath = yield* authorization.authorize(scope.projectPath)
    if (!scope.sessionId && !scope.workspaceId) {
      return { projectPath, workspacePath: projectPath, workspaceId: null }
    }
    const repository = yield* SessionWorkspaceResourceRepository
    const workspace = yield* scope.sessionId
      ? repository.getBound(SessionId(scope.sessionId))
      : repository.getById(scope.workspaceId ?? '')
    if (!workspace) return yield* Effect.fail(new Error('This Session has no active Workspace.'))
    const root = yield* validateRequiredProjectPath(workspace.projectPath)
    if (root !== projectPath) {
      return yield* Effect.fail(new Error('This Session belongs to a different project.'))
    }
    return {
      projectPath,
      // Planned worktrees have a real future path, not necessarily a pending:// placeholder.
      // Definition management remains available before birth; run admission still rejects pending bindings.
      workspacePath: workspace.pending ? projectPath : workspace.workingPath,
      workspaceId: workspace.id,
      ...(scope.sessionId ? { sessionId: scope.sessionId } : {}),
    }
  })
}

/**
 * A read in a Session folder that is gone, such as a worktree removed outside OpenWaggle, answers
 * with the Host's sentence: refused, each poll of it was an error the window logged.
 */
function answerFolderMissing<A>(workspacePath: string, read: Effect.Effect<A, Error>) {
  return read.pipe(
    Effect.catch((error) =>
      Effect.gen(function* () {
        const missing = isMissingPathError(error)
          ? yield* Effect.promise(() => missingSessionFolderSentence(workspacePath))
          : null
        if (missing === null) return yield* Effect.fail(error)
        return { type: SESSION_FOLDER_MISSING_CODE, message: missing } as const
      }),
    ),
  )
}

export function manageProjectActions(rawRequest: unknown) {
  return Effect.gen(function* () {
    const request = decodeUnknownOrThrow(actionManagementRequestSchema, rawRequest)
    const workspace = yield* resolveActionManagementWorkspace(request.scope)
    const catalog = yield* ActionCatalogService
    const runs = yield* ActionRunService
    const requireWorkspace = () => {
      const effect: Effect.Effect<ActionRunWorkspace, Error> =
        workspace.workspaceId === null
          ? Effect.fail(new Error('Select a Session to run or inspect actions in its Workspace.'))
          : Effect.succeed({ ...workspace, workspaceId: workspace.workspaceId })
      return effect
    }
    return yield* match(request.operation)
      .with(
        { type: 'preparation' },
        { type: 'stop-setup' },
        { type: 'select-preparation' },
        { type: 'adopt-preparation' },
        { type: 'review-snapshot' },
        { type: 'run-preparation' },
        { type: 'skip-preparation' },
        (operation) =>
          requireWorkspace().pipe(
            Effect.flatMap((workspace) => manageWorkspacePreparation(workspace, operation)),
          ),
      )
      .with({ type: 'retained-preparation' }, () => listRetainedPreparation(workspace.projectPath))
      .with({ type: 'worktree-usage' }, () =>
        listWorktreeUsage(workspace.projectPath).pipe(
          Effect.map((worktrees) => ({ type: 'worktree-usage', worktrees }) as const),
        ),
      )
      .with({ type: 'worktree-removal-preview' }, ({ path }) =>
        previewWorktreeRemoval(workspace.projectPath, path).pipe(
          Effect.map((preview) => ({ type: 'worktree-removal-preview', ...preview }) as const),
        ),
      )
      .with({ type: 'catalog' }, () =>
        answerFolderMissing(
          workspace.workspacePath,
          catalog
            .read({
              ...workspace,
              workspacePath: workspace.workspacePath.startsWith('pending://')
                ? workspace.projectPath
                : workspace.workspacePath,
            })
            .pipe(Effect.map((catalog) => ({ type: 'catalog', catalog }) as const)),
        ),
      )
      .with({ type: 'edit' }, ({ revision, edit }) =>
        catalog
          .edit(
            {
              ...workspace,
              workspacePath: workspace.workspacePath.startsWith('pending://')
                ? workspace.projectPath
                : workspace.workspacePath,
            },
            revision,
            edit,
          )
          .pipe(Effect.map((catalog) => ({ type: 'catalog', catalog }) as const)),
      )
      .with({ type: 'discover' }, () =>
        answerFolderMissing(
          workspace.workspacePath,
          catalog
            .discover(
              workspace.workspacePath.startsWith('pending://')
                ? workspace.projectPath
                : workspace.workspacePath,
            )
            .pipe(Effect.map((discovery) => ({ type: 'discovery', discovery }) as const)),
        ),
      )
      .with({ type: 'runs' }, () =>
        (workspace.workspaceId ? runs.list(workspace.workspaceId) : Effect.succeed([])).pipe(
          Effect.map((runs) => ({ type: 'runs', runs }) as const),
        ),
      )
      .with({ type: 'start' }, (operation) =>
        requireWorkspace().pipe(
          Effect.flatMap((workspace) =>
            runs.start({
              workspace,
              actionId: operation.actionId,
              requestId: operation.requestId,
              ...(operation.expectedExecutionKey === undefined
                ? {}
                : { expectedExecutionKey: operation.expectedExecutionKey }),
              ...(operation.restartRunId === undefined
                ? {}
                : { restartRunId: operation.restartRunId }),
            }),
          ),
          Effect.map((run) => ({ type: 'run', run }) as const),
        ),
      )
      .with({ type: 'stop' }, ({ runId }) =>
        requireWorkspace().pipe(
          Effect.flatMap(({ workspaceId }) => runs.stop(workspaceId, runId)),
          Effect.map((run) => ({ type: 'run', run }) as const),
        ),
      )
      .with({ type: 'output' }, ({ runId, afterOffset }) =>
        requireWorkspace().pipe(
          Effect.flatMap(({ workspaceId }) => runs.output(workspaceId, runId, afterOffset)),
          Effect.map((output) => ({ type: 'output', output }) as const),
        ),
      )
      .exhaustive()
  })
}
