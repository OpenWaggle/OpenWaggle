import type * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import { SESSION_WORKTREE_BRANCH_PREFIX } from '@shared/utils/worktree'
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
  return sql.withTransaction(update)
}

interface StartedRow {
  readonly session_id: string
  readonly worktree_branch: string
  readonly unnamed: number
}

/**
 * The Session Work on this already started for a request: unarchived, in `projectPath`, with a
 * managed worktree that is not gone, named after one of `branches`, or after one of
 * `linkedBranches` when the Session links the request, or pending on the name it was born with
 * (`ow/session-<workspace>`) when it links the request: a call whose naming failed, or a Session
 * the person linked and never ran. That one is `unnamed`, and Work on this names it. One the
 * request is linked to comes first, then the latest. Null when there is none.
 */
export function startedWorktreeSession(
  sql: SqlClient.SqlClient,
  input: {
    readonly requestKey: string | null
    readonly projectPath: string
    readonly branches: readonly string[]
    readonly linkedBranches: readonly string[]
  },
) {
  const linkedBranch =
    input.linkedBranches.length === 0
      ? sql`0`
      : sql`(link.session_id IS NOT NULL
          AND workspace.worktree_branch IN ${sql.in([...input.linkedBranches])})`
  const unnamed = sql`(workspace.lifecycle_state = 'pending'
    AND workspace.worktree_branch = ${SESSION_WORKTREE_BRANCH_PREFIX} || workspace.id)`
  return sql<StartedRow>`
    SELECT binding.session_id, workspace.worktree_branch, ${unnamed} AS unnamed
    FROM session_workspace_bindings AS binding
    JOIN sessions AS session ON session.id = binding.session_id
    JOIN workspace_resources AS workspace ON workspace.id = binding.workspace_id
    LEFT JOIN session_change_request_links AS link
      ON link.session_id = binding.session_id AND link.request_key = ${input.requestKey}
        AND link.dismissed_at IS NULL
    WHERE session.archived = 0 AND session.project_path = ${input.projectPath}
      AND workspace.kind = ${'managed-worktree'}
      AND workspace.lifecycle_state IN ('pending', 'materializing', 'ready')
      AND (workspace.worktree_branch IN ${sql.in([...input.branches])} OR ${linkedBranch}
        OR (link.session_id IS NOT NULL AND ${unnamed}))
    ORDER BY (link.session_id IS NOT NULL) DESC, session.created_at DESC
    LIMIT 1
  `.pipe(
    Effect.map((rows) => {
      const row = rows[0]
      if (row === undefined) return null
      return {
        sessionId: row.session_id,
        branch: row.worktree_branch,
        unnamed: row.unnamed === 1,
      }
    }),
  )
}
