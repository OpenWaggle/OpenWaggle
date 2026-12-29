import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { appLifecycle } from '../../host-shell/app-lifecycle'
import { appPaths } from '../../host-shell/app-paths'
import { ActionCatalogService } from '../../ports/action-catalog-service'
import { GitWorktreeService } from '../../ports/git-worktree-service'
import { WorkspaceExecutionAdmission } from '../../ports/workspace-execution-admission'
import { WorkspacePreparationService } from '../../ports/workspace-preparation-service'
import { platformPath } from '../../platform/platform-services'
import { getSessionHostEventRuntime } from '../../session-host/session-host-events'
import { createActionProcessRunner } from './action-process'
import { ManagedWorkspacePreparation } from './managed-workspace-preparation'
import { createPreparationPersistence } from './preparation-persistence'
import { createPreparationExecutor } from './preparation-process'
import { rememberPreparationReview } from './preparation-review'
import { acknowledgePreparationStart } from './preparation-start-acknowledgement'

function attempt<T>(operation: () => Promise<T>) {
  return Effect.tryPromise({
    try: operation,
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })
}
export const HostWorkspacePreparationServiceLive = Layer.effect(
  WorkspacePreparationService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const catalog = yield* ActionCatalogService
    const admission = yield* WorkspaceExecutionAdmission
    const gitWorktrees = yield* GitWorktreeService
    let execute: ReturnType<typeof createPreparationExecutor> | null = null
    const engine = new ManagedWorkspacePreparation({
      persistence: createPreparationPersistence(sql),
      rememberReview: (workspace, definition, enabled) =>
        Effect.runPromise(rememberPreparationReview(catalog, workspace, definition, enabled)),
      catalog: (workspace) =>
        Effect.runPromise(
          catalog.read({
            ...workspace,
            workspacePath: workspace.workspacePath.startsWith('pending://')
              ? workspace.projectPath
              : workspace.workspacePath,
          }),
        ),
      execute: (input) => {
        execute ??= createPreparationExecutor(
          createActionProcessRunner(appLifecycle.version()),
          platformPath().join(appPaths.userData(), 'preparation'),
          appLifecycle.version(),
        )
        return execute(input)
      },
      acquireLiveness: () => getSessionHostEventRuntime().liveness.acquire('action-run'),
      inspectLinkedWorktree: (projectPath, candidatePath) =>
        Effect.runPromise(gitWorktrees.inspectLinkedWorktree(projectPath, candidatePath)),
      listLocalWorkspaceIds: () =>
        Effect.runPromise(
          sql<{ readonly id: string }>`
            SELECT id FROM workspace_resources WHERE kind = ${'local'}
          `.pipe(Effect.map((rows) => new Set(rows.map((row) => row.id)))),
        ),
    })
    yield* Effect.addFinalizer(() =>
      attempt(async () => {
        await execute?.shutdown()
        await engine.waitForRuns()
      }).pipe(Effect.orDie),
    )
    let recovery: Promise<void> | null = null
    return {
      prepareBirth: (workspace) => attempt(() => engine.prepareBirth(workspace)),
      stopSetup: (workspace, attemptId) => attempt(() => engine.stopSetup(workspace, attemptId)),
      stopActiveSetup: (workspaceId) => attempt(() => engine.stopActiveSetup(workspaceId)),
      isSetupRunning: (workspaceId) => Effect.sync(() => engine.isSetupRunning(workspaceId)),
      capture: (workspace, profileId) => attempt(() => engine.capture(workspace, profileId)),
      read: (workspace) => attempt(() => engine.read(workspace)),
      inspectWorkspaceGeneration: (workspace) =>
        attempt(() => engine.inspectWorkspaceGeneration(workspace)),
      completeWorktreeBirth: (workspace) => attempt(() => engine.completeWorktreeBirth(workspace)),
      owesSetupAfterRunBirth: (workspace) =>
        attempt(() => engine.owesSetupAfterRunBirth(workspace)),
      select: (workspace, profileId, revision) =>
        attempt(() => engine.select(workspace, profileId, revision)),
      adopt: (workspace, revision) => attempt(() => engine.adopt(workspace, revision)),
      startSetup: (workspace, revision) =>
        admission.withWorkspaceMutation(
          workspace.workspaceId,
          admission
            .requireActive(workspace)
            .pipe(
              Effect.andThen(
                attempt(() =>
                  acknowledgePreparationStart((onStarted) =>
                    engine.run(workspace, 'setup', revision, onStarted),
                  ),
                ),
              ),
            ),
        ),
      // Cleanup is called only inside the worktree-removal admission and its action fence.
      run: (workspace, phase, revision) =>
        phase === 'cleanup'
          ? attempt(() => engine.run(workspace, phase, revision))
          : admission.withWorkspaceMutation(
              workspace.workspaceId,
              (phase === 'setup' ? admission.requireActive(workspace) : Effect.void).pipe(
                Effect.andThen(attempt(() => engine.run(workspace, phase, revision))),
              ),
            ),
      skip: (workspace, phase, revision) => attempt(() => engine.skip(workspace, phase, revision)),
      review: (workspace, definitionId, enabled, revision) =>
        attempt(() => engine.review(workspace, definitionId, enabled, revision)),
      requireSetup: (workspace, options) =>
        admission.withWorkspaceMutation(
          workspace.workspaceId,
          admission
            .requireActive(workspace)
            .pipe(Effect.andThen(attempt(() => engine.requireSetup(workspace, options)))),
        ),
      environment: (workspaceId) => attempt(() => engine.environment(workspaceId)),
      recoverAfterHostLoss: attempt(() => {
        recovery ??= engine.recoverAfterHostLoss()
        return recovery
      }),
    }
  }),
)
