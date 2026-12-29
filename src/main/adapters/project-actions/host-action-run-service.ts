import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { appLifecycle } from '../../host-shell/app-lifecycle'
import { appPaths } from '../../host-shell/app-paths'
import { createLogger } from '../../logger'
import { ActionCatalogService } from '../../ports/action-catalog-service'
import { ActionRunService } from '../../ports/action-run-service'
import { WorkspaceExecutionAdmission } from '../../ports/workspace-execution-admission'
import { WorkspacePreparationService } from '../../ports/workspace-preparation-service'
import { platformPath } from '../../platform/platform-services'
import { getSessionHostEventRuntime } from '../../session-host/session-host-events'
import { recordUsageStatistics } from '../../usage-statistics/usage-statistics-recorder'
import { makeTerminalHistoryStore } from '../terminal/terminal-history-store'
import { cleanupDeletedActionHistory } from './action-history-cleanup'
import { type ActionProcessRunner, createActionProcessRunner } from './action-process'
import { readActionWorkspaceEnvironment } from './action-workspace-environment'
import { createManagedActionRuns } from './managed-action-runs'
import { createSqliteActionRunPersistence } from './sqlite-action-runs'

const logger = createLogger('project-action-runs')
const runError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))
function attempt<T>(operation: () => Promise<T>) {
  return Effect.tryPromise({ try: operation, catch: runError })
}

export const HostActionRunServiceLive = Layer.effect(
  ActionRunService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const catalog = yield* ActionCatalogService
    const preparation = yield* WorkspacePreparationService
    const persistence = createSqliteActionRunPersistence(sql)
    const admission = yield* WorkspaceExecutionAdmission
    const history = makeTerminalHistoryStore(
      platformPath().join(appPaths.userData(), 'action-logs'),
    )
    const cleanupHistory = cleanupDeletedActionHistory(sql, history, (workspaceId, cause) =>
      logger.warn('Deleted workspace action history cleanup will be retried', {
        workspaceId,
        error: runError(cause).message,
      }),
    )
    let processRunner: ActionProcessRunner | null = null
    const runner = () => {
      processRunner ??= createActionProcessRunner(appLifecycle.version())
      return processRunner
    }
    const runs = createManagedActionRuns({
      persistence,
      history,
      runner: {
        validate: (invocation, environment) => runner().validate(invocation, environment),
        start: (input) => runner().start(input),
      },
      catalog: (scope) => Effect.runPromise(catalog.read(scope)),
      environment: (workspace) => readActionWorkspaceEnvironment(preparation, workspace),
      acquireLiveness: () => getSessionHostEventRuntime().liveness.acquire('action-run'),
      reportError: (error) =>
        logger.error('Managed action operation failed', { error: runError(error).message }),
    })
    yield* Effect.addFinalizer(() => attempt(() => runs.shutdown()).pipe(Effect.orDie))
    let recovery: Promise<void> | null = null
    return {
      start: (input) =>
        admission
          .withWorkspaceMutation(
            input.workspace.workspaceId,
            admission
              .requireActive(input.workspace)
              .pipe(Effect.andThen(attempt(() => runs.start(input)))),
          )
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => recordUsageStatistics({ kind: 'feature', flag: 'project_action' })),
            ),
          ),
      withWorkspaceMutation: admission.withWorkspaceMutation,
      list: (workspaceId) => attempt(() => runs.list(workspaceId)),
      output: (workspaceId, runId, afterOffset) =>
        attempt(() => runs.output(workspaceId, runId, afterOffset)),
      stop: (workspaceId, runId) => attempt(() => runs.stop(workspaceId, runId)),
      stopWorkspaceRuns: (workspaceId) =>
        Effect.all(
          [
            attempt(() => runs.stopWorkspaceRuns(workspaceId)),
            preparation.stopActiveSetup(workspaceId),
          ],
          { concurrency: 'unbounded' },
        ).pipe(Effect.asVoid),
      stopWorkspaceServices: (workspaceId) =>
        Effect.all(
          [
            attempt(() => runs.stopWorkspaceServices(workspaceId)),
            preparation.stopActiveSetup(workspaceId),
          ],
          { concurrency: 'unbounded' },
        ).pipe(Effect.asVoid),
      cleanupDeletedWorkspaces: cleanupHistory,
      recoverAfterHostLoss: attempt(() => {
        recovery ??= persistence.interruptAfterHostLoss()
        return recovery
      }).pipe(Effect.andThen(cleanupHistory)),
    }
  }),
)
