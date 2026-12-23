import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'

/**
 * A forked or cloned Session keeps its source's linked change requests, dismissed ones included,
 * so a branch lookup in the copy does not bring back a link the person removed from the source.
 */
export function copySessionChangeRequestLinks(
  sql: SqlClient.SqlClient,
  command: { readonly operation: string; readonly sourceSessionId?: string },
  sessionId: string,
) {
  const sourceSessionId = command.operation === 'fork' ? command.sourceSessionId : undefined
  if (sourceSessionId === undefined) return Effect.void
  return sql`
    INSERT OR IGNORE INTO session_change_request_links (
      session_id, request_key, provider, host, owner, repository, number, url, source,
      linked_at, dismissed_at, snapshot_json
    )
    SELECT ${sessionId}, request_key, provider, host, owner, repository, number, url, source,
      linked_at, dismissed_at, snapshot_json
    FROM session_change_request_links WHERE session_id = ${sourceSessionId}
  `.pipe(Effect.asVoid)
}
