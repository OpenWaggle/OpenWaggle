import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { runStoreEffect } from '../store-runtime'
import { EMPTY_INDEX } from './constants'

/**
 * A deleted Session's Chat folder, by Workspace id (ADR 0076): where it is, and whether a Session
 * still works in it. Null once its Workspace record is gone.
 */
export async function readDeletedSessionChatFolder(workspaceId: string) {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{ readonly working_path: string; readonly bound: number }>`
        SELECT working_path,
               EXISTS (
                 SELECT 1 FROM session_workspace_bindings WHERE workspace_id = ${workspaceId}
               ) AS bound
        FROM workspace_resources
        WHERE id = ${workspaceId} AND kind = ${'chat-folder'}
        LIMIT 1
      `
      const row = rows[EMPTY_INDEX]
      return row ? { path: row.working_path, inUse: row.bound === 1 } : null
    }),
  )
}

/** Forgets a Chat folder no Session works in or owns any more; the folder itself is left alone. */
export async function forgetChatFolderWorkspace(workspaceId: string) {
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        DELETE FROM workspace_resources
        WHERE id = ${workspaceId} AND kind = ${'chat-folder'}
          AND NOT EXISTS (
            SELECT 1 FROM session_workspace_bindings WHERE workspace_id = ${workspaceId}
          )
          AND NOT EXISTS (SELECT 1 FROM session_chat_folders WHERE workspace_id = ${workspaceId})
      `
    }),
  )
}
