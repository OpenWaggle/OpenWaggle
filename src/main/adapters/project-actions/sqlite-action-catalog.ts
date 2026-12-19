import * as SqlClient from 'effect/sql/SqlClient'
import { decodeUnknownExactOrThrow } from '@shared/schema'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type { ActionCatalog } from '@shared/types/action-definitions'
import { type ActionCatalogScope, ActionCatalogService } from '../../ports/action-catalog-service'
import { createActionCatalog } from './action-catalog'
import {
  type ActionStatePersistence,
  decodeLocalActionState,
  localActionStateSchema,
} from './local-action-state'
import { discoverProjectTasks } from './task-discovery'

interface CatalogRow {
  readonly revision: number
  readonly state_json: string
}
const catalogError = (cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause)))

/** The task references saved actions and preparation steps run, for discovery to explain. */
function savedTaskReferences(catalog: ActionCatalog) {
  return [...catalog.actions, ...catalog.preparation].flatMap(({ definition }) =>
    definition.invocation.type === 'task' ? [definition.invocation.task] : [],
  )
}

/** The workspace's tasks, with the reason for each saved task discovery leaves out on purpose. */
export async function discoverCatalogTasks(
  catalog: { readonly read: (scope: ActionCatalogScope) => Promise<ActionCatalog> },
  scope: ActionCatalogScope,
) {
  // A catalog that cannot be read reports that itself; discovery still lists the tasks.
  const saved = await catalog.read(scope).then(savedTaskReferences, () => [])
  return discoverProjectTasks(scope.workspacePath, saved)
}

export function createSqliteActionStatePersistence(sql: SqlClient.SqlClient) {
  return {
    readWorkspace: (projectPath, workspacePath) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const rows = yield* sql<{ readonly id: string; readonly ready: number }>`
            SELECT id, lifecycle_state = 'ready' AS ready FROM workspace_resources
            WHERE project_path = ${projectPath} AND working_path = ${workspacePath} LIMIT 1`
          const row = rows[0]
          return row ? { id: row.id, ready: row.ready === 1 } : null
        }),
      ),
    read: (projectPath) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const rows =
            yield* sql<CatalogRow>`SELECT revision, state_json FROM project_action_catalogs WHERE project_path = ${projectPath}`
          const row = rows[0]
          return row
            ? { revision: row.revision, state: decodeLocalActionState(row.state_json) }
            : null
        }),
      ),
    write: (projectPath, expectedRevision, input) =>
      Effect.runPromise(
        sql.withTransaction(
          Effect.gen(function* () {
            const state = decodeUnknownExactOrThrow(localActionStateSchema, input)
            const rows =
              yield* sql<CatalogRow>`SELECT revision, state_json FROM project_action_catalogs WHERE project_path = ${projectPath}`
            if ((rows[0]?.revision ?? 0) !== expectedRevision) {
              return yield* Effect.fail(
                new Error('Project Actions changed in local storage. Reload before saving.'),
              )
            }
            const revision = expectedRevision + 1
            yield* sql`INSERT INTO project_action_catalogs (project_path, revision, state_json, updated_at)
        VALUES (${projectPath}, ${revision}, ${JSON.stringify(state)}, ${Date.now()})
        ON CONFLICT(project_path) DO UPDATE SET revision = excluded.revision, state_json = excluded.state_json, updated_at = excluded.updated_at`
            return { revision, state }
          }),
        ),
      ),
  } satisfies ActionStatePersistence
}

export const SqliteActionCatalogServiceLive = Layer.effect(
  ActionCatalogService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const catalog = createActionCatalog(createSqliteActionStatePersistence(sql))
    return {
      read: (scope) => Effect.tryPromise({ try: () => catalog.read(scope), catch: catalogError }),
      edit: (scope, revision, edit) =>
        Effect.tryPromise({ try: () => catalog.edit(scope, revision, edit), catch: catalogError }),
      restorePreparationReview: (scope, granted, previous) =>
        Effect.tryPromise({
          try: () => catalog.restorePreparationReview(scope, granted, previous),
          catch: catalogError,
        }),
      discover: (scope) =>
        Effect.tryPromise({ try: () => discoverCatalogTasks(catalog, scope), catch: catalogError }),
    }
  }),
)
