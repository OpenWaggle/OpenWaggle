import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as SqlClient from 'effect/sql/SqlClient'
import {
  UsageCostKnownSessionsService,
  UsageCostManagedWorktreesService,
} from '../ports/usage-cost'

interface ManagedWorktreeRow {
  readonly working_path: string
  readonly project_path: string
}

/**
 * Every managed worktree's Workspace record, whatever its lifecycle: a record whose folder was
 * removed stays while archived Sessions are bound to it (ADR 0060), and still names the project.
 */
export const SqliteUsageCostManagedWorktreesLive = Layer.effect(
  UsageCostManagedWorktreesService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return UsageCostManagedWorktreesService.of({
      list: () =>
        sql<ManagedWorktreeRow>`
          SELECT working_path, project_path FROM workspace_resources
          WHERE kind = ${'managed-worktree'} AND project_path IS NOT NULL
        `.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({ workingPath: row.working_path, projectPath: row.project_path })),
          ),
          Effect.mapError(
            (cause) => new Error('Failed to list managed worktree Workspaces.', { cause }),
          ),
        ),
    })
  }),
)

interface KnownSessionRow {
  readonly id: string
  readonly pi_session_file: string
  readonly title: string | null
  readonly hive_root_session_id: string | null
  readonly worktree_branch: string | null
}

/** Every Session with a Pi file, its Hive's Queen when it is a Worker, and its worktree branch. */
export const SqliteUsageCostKnownSessionsLive = Layer.effect(
  UsageCostKnownSessionsService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return UsageCostKnownSessionsService.of({
      list: () =>
        sql<KnownSessionRow>`
          SELECT sessions.id, sessions.pi_session_file, sessions.title,
            lineage.hive_root_session_id, workspaces.worktree_branch
          FROM sessions
          LEFT JOIN session_spawn_lineage AS lineage ON lineage.child_session_id = sessions.id
          LEFT JOIN session_workspace_bindings AS bindings ON bindings.session_id = sessions.id
          LEFT JOIN workspace_resources AS workspaces
            ON workspaces.id = bindings.workspace_id AND workspaces.kind = ${'managed-worktree'}
          WHERE sessions.pi_session_file IS NOT NULL
        `.pipe(
          Effect.map((rows) =>
            rows.map((row) => ({
              piSessionFile: row.pi_session_file,
              sessionId: row.id,
              title: row.title,
              hiveRootSessionId: row.hive_root_session_id,
              worktreeBranch: row.worktree_branch,
            })),
          ),
          Effect.mapError(
            (cause) => new Error('Failed to list Sessions for Usage & Cost.', { cause }),
          ),
        ),
    })
  }),
)

/** What Usage & Cost reads from the Host database: managed worktrees and known Sessions. */
export const SqliteUsageCostHostRecordsLive = Layer.mergeAll(
  SqliteUsageCostManagedWorktreesLive,
  SqliteUsageCostKnownSessionsLive,
)
