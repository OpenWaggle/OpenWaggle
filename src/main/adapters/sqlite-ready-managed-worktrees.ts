import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import type { ReadyManagedWorktreeMetadata } from '../ports/session-workspace-resource-repository'

interface ReadyManagedWorktreeRow {
  readonly id: string
  readonly working_path: string
  readonly last_used_at: number | null
}

/** Lists ready managed worktrees belonging to `projectPath`, ordered with session recency. */
export function listReadyManagedWorktreesForProject(sql: SqlClient.SqlClient, projectPath: string) {
  return sql<ReadyManagedWorktreeRow>`
    SELECT
      resources.id,
      resources.working_path,
      MAX(COALESCE(sessions.updated_at, resources.updated_at)) AS last_used_at
    FROM workspace_resources AS resources
    LEFT JOIN session_workspace_bindings AS bindings ON bindings.workspace_id = resources.id
    LEFT JOIN sessions ON sessions.id = bindings.session_id
    WHERE resources.project_path = ${projectPath}
      AND resources.kind = ${'managed-worktree'}
      AND resources.lifecycle_state = ${'ready'}
    GROUP BY resources.id
  `.pipe(
    Effect.map((rows) =>
      rows.map(
        (row) =>
          ({
            id: row.id,
            workingPath: row.working_path,
            lastUsedAt: row.last_used_at ?? 0,
          }) satisfies ReadyManagedWorktreeMetadata,
      ),
    ),
    Effect.mapError((cause) => new Error('Failed to list ready managed worktrees.', { cause })),
  )
}
