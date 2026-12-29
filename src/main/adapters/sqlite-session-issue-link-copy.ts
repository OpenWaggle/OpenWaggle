import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'

/**
 * A forked Session (including `sessions:clone-to-new`, which calls `forkSession(..., 'at')`) keeps
 * its source Session's linked issues, dismissed ones included, so unlinked rows stay dismissed on
 * the copy.
 */
export function copySessionIssueLinks(
  sql: SqlClient.SqlClient,
  command: { readonly operation: string; readonly sourceSessionId?: string },
  sessionId: string,
) {
  const sourceSessionId = command.operation === 'fork' ? command.sourceSessionId : undefined
  if (sourceSessionId === undefined) return Effect.void
  return sql`
    INSERT OR IGNORE INTO session_issue_links (
      session_id, issue_key, tracker, host, owner, repository, number, url, source,
      linked_at, dismissed_at, snapshot_json
    )
    SELECT ${sessionId}, issue_key, tracker, host, owner, repository, number, url, source,
      linked_at, dismissed_at, snapshot_json
    FROM session_issue_links WHERE session_id = ${sourceSessionId}
  `.pipe(Effect.asVoid)
}
