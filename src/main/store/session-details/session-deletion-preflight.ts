import type * as SqlClient from 'effect/sql/SqlClient'
import { SESSION_NOT_ARCHIVED_MESSAGE } from '@shared/types/archived-items'
import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { EMPTY_INDEX } from './constants'
import { assertSessionDeleteSatisfiesForeignKeys } from './session-row-deletion'

export function assertSessionHasNoForks(sql: SqlClient.SqlClient, id: SessionId) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly derived_session_id: string }>`
      SELECT derived_session_id
      FROM session_derivations
      WHERE source_session_id = ${id}
      ORDER BY created_at, derived_session_id
      LIMIT 1
    `
    const fork = rows[EMPTY_INDEX]
    if (fork) {
      throw new Error(
        `Session deletion was refused because fork ${fork.derived_session_id} still depends on it.`,
      )
    }
  })
}

export function assertSessionHasNoWorkers(sql: SqlClient.SqlClient, id: SessionId) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly child_session_id: string }>`
      SELECT child_session_id FROM (
        SELECT child_session_id, created_at
        FROM session_spawn_lineage
        WHERE parent_session_id = ${id} OR hive_root_session_id = ${id}
        UNION ALL
        SELECT session_id AS child_session_id, created_at
        FROM session_lineage
        WHERE parent_session_id = ${id}
      )
      ORDER BY created_at, child_session_id
      LIMIT 1
    `
    const worker = rows[EMPTY_INDEX]
    if (worker) {
      throw new Error(
        `Session deletion was refused because worker ${worker.child_session_id} still depends on it.`,
      )
    }
  })
}

/**
 * Refuses the deletion of a Session that alone works in a managed worktree another operation is
 * changing: a handoff is writing it, or a removal from Settings is under way. The worktree's
 * removal, which follows the deletion, is refused for as long, and the Session's row would be
 * gone by then with its worktree left. This runs in the transaction that deletes the row.
 */
export function assertSessionWorktreeNotChanging(sql: SqlClient.SqlClient, id: SessionId) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly lifecycle_state: string }>`
      SELECT resources.lifecycle_state
      FROM session_workspace_bindings AS bindings
      JOIN workspace_resources AS resources ON resources.id = bindings.workspace_id
      WHERE bindings.session_id = ${id} AND resources.kind = ${'managed-worktree'}
        AND resources.lifecycle_state IN (${'materializing'}, ${'releasing'})
        AND NOT EXISTS (
          SELECT 1 FROM session_workspace_bindings AS others
          WHERE others.workspace_id = resources.id AND others.session_id != ${id}
        )
      LIMIT 1
    `
    if (rows[EMPTY_INDEX]) {
      throw new Error(
        'Session deletion was refused because its worktree is being changed. Try again when that has finished.',
      )
    }
  })
}

/**
 * The delete from the Archived items page keeps a session restored since it was selected. This
 * check runs in the transaction that journals the deletion, so a restore either commits before it
 * (the session is kept) or is refused by the removal fence while the delete proceeds.
 */
export function assertSessionArchived(sql: SqlClient.SqlClient, id: SessionId) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly archived: number }>`
      SELECT archived FROM sessions WHERE id = ${id} LIMIT 1
    `
    if (rows[EMPTY_INDEX]?.archived !== 1) throw new Error(SESSION_NOT_ARCHIVED_MESSAGE)
  })
}

/**
 * Refuses a Session deletion that would break what depends on the Session: its forks, its Hive
 * Workers, or any other durable row a foreign key ties to it.
 */
export function assertSessionDeletable(sql: SqlClient.SqlClient, id: SessionId) {
  return Effect.gen(function* () {
    yield* assertSessionHasNoForks(sql, id)
    yield* assertSessionHasNoWorkers(sql, id)
    yield* assertSessionDeleteSatisfiesForeignKeys(sql, id)
  })
}
