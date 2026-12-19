import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { runStoreEffect } from '../store-runtime'

/**
 * Records in a Session's deletion journal the managed worktree folder the deletion keeps because
 * the Session's project folder no longer exists (#634), or clears it (null) when the deletion
 * removes its worktree after all. Written before the Workspace is forgotten, so a deletion that
 * fails or stops afterwards still names the folder when recovery finishes it.
 */
export async function recordSessionDeletionKeptWorktree(id: SessionId, path: string | null) {
  await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        UPDATE session_deletion_operations
        SET kept_worktree_path = ${path}, updated_at = ${Date.now()}
        WHERE session_id = ${id}
      `
    }),
  )
}
