import type * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'

interface ChangesRow {
  readonly changes: number
}

/**
 * Names the branch a Session's managed worktree is born on, only while that worktree is pending:
 * birth checks the branch out when it exists and makes it otherwise ("Work on this", issue #702).
 */
export function nameWorktreeBranch(
  sql: SqlClient.SqlClient,
  input: { readonly sessionId: SessionId; readonly branch: string },
) {
  // One transaction, so `changes()` counts this update and not another fiber's statement.
  const update = Effect.gen(function* () {
    yield* sql`
      UPDATE workspace_resources
      SET worktree_branch = ${input.branch}, updated_at = ${Date.now()}
      WHERE kind = ${'managed-worktree'}
        AND lifecycle_state = ${'pending'}
        AND id = (
          SELECT workspace_id FROM session_workspace_bindings WHERE session_id = ${input.sessionId}
        )
    `
    const rows = yield* sql<ChangesRow>`SELECT changes() AS changes`
    return (rows[0]?.changes ?? 0) > 0
  })
  return sql
    .withTransaction(update)
    .pipe(
      Effect.mapError(
        (cause) => new Error("Failed to name the Session worktree's branch.", { cause }),
      ),
    )
}
