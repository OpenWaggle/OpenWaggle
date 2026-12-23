import type * as SqlClient from 'effect/sql/SqlClient'
import type { SessionQueryRequest } from '@shared/types/session-query'
import * as Effect from 'effect/Effect'

type CatalogQuery = Extract<
  SessionQueryRequest['query'],
  { operation: 'list' | 'search' | 'delegations-list' | 'delegations-conflicts' }
>

function isCatalogQuery(query: SessionQueryRequest['query']): query is CatalogQuery {
  return (
    query.operation === 'list' ||
    query.operation === 'search' ||
    query.operation === 'delegations-list' ||
    query.operation === 'delegations-conflicts'
  )
}

/**
 * The project a working path stands for, by the Host's Workspace-to-project rule
 * (`projectOfWorkspacePath` with `insideManagedWorktrees`): a Session's managed worktree, or a
 * directory inside one, is that Session's project; any other path is the project at that path.
 */
export function projectOfWorkingPath(sql: SqlClient.SqlClient, workingPath: string) {
  return sql<{ readonly project_path: string }>`
    SELECT sessions.project_path FROM workspace_resources
    JOIN session_workspace_bindings
      ON session_workspace_bindings.workspace_id = workspace_resources.id
    JOIN sessions ON sessions.id = session_workspace_bindings.session_id
    WHERE workspace_resources.kind = ${'managed-worktree'}
      AND workspace_resources.lifecycle_state = ${'ready'}
      AND (workspace_resources.working_path = ${workingPath}
        OR substr(${workingPath}, 1, length(workspace_resources.working_path) + 1)
          IN (workspace_resources.working_path || '/', workspace_resources.working_path || '\\'))
      AND sessions.project_path IS NOT NULL AND sessions.project_path != ''
    ORDER BY length(workspace_resources.working_path) DESC
    LIMIT 1
  `.pipe(Effect.map((rows) => rows[0]?.project_path ?? workingPath))
}

/**
 * The Chat folder a working path is, or is inside. A Chat and its Workers have no project and
 * work there (ADR 0076), so for them the current scope is the Sessions bound to that folder.
 */
function chatFolderOfWorkingPath(sql: SqlClient.SqlClient, workingPath: string) {
  return sql<{ readonly working_path: string }>`
    SELECT working_path FROM workspace_resources
    WHERE kind = ${'chat-folder'}
      AND (working_path = ${workingPath}
        OR substr(${workingPath}, 1, length(working_path) + 1)
          IN (working_path || '/', working_path || '\\'))
    ORDER BY length(working_path) DESC
    LIMIT 1
  `.pipe(Effect.map((rows) => rows[0]?.working_path))
}

/**
 * A catalog query's `workingPath` means the caller's current project, with every worktree of it
 * (issue #352): rewrite it to that project before the catalog filters by `projectPath`. This runs
 * after authorization, which treats a query without `projectPath` as discovery bounded by the
 * caller's scope, so a Worker sees itself and its own Workers in its project. In a Chat folder it
 * stays a `workingPath`, which the catalog reads as the Sessions bound there. An explicit
 * `projectPath` wins over `workingPath`.
 */
export function resolveCurrentProjectQuery(sql: SqlClient.SqlClient, request: SessionQueryRequest) {
  const query = request.query
  if (!isCatalogQuery(query) || query.workingPath === undefined) {
    const effect: Effect.Effect<SessionQueryRequest, unknown> = Effect.succeed(request)
    return effect
  }
  const { workingPath, ...rest } = query
  if (rest.projectPath !== undefined) {
    const effect: Effect.Effect<SessionQueryRequest, unknown> = Effect.succeed({
      ...request,
      query: rest,
    })
    return effect
  }
  const effect: Effect.Effect<SessionQueryRequest, unknown> = Effect.gen(function* () {
    const chatFolder = yield* chatFolderOfWorkingPath(sql, workingPath)
    if (chatFolder !== undefined) {
      const inChat: SessionQueryRequest = {
        ...request,
        query: { ...rest, workingPath: chatFolder },
      }
      return inChat
    }
    const projectPath = yield* projectOfWorkingPath(sql, workingPath)
    const inProject: SessionQueryRequest = { ...request, query: { ...rest, projectPath } }
    return inProject
  })
  return effect
}
