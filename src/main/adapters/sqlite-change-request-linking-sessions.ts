import { Schema } from '@shared/schema'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { ChangeRequestLinkingSession } from '../ports/change-request-session-workspaces'
import { decodeSqlRows } from './sqlite-row-schema'

/* The Sessions that link each of a list's requests, with what a row shows of them (story 37). */

const linkingRowSchema = Schema.Struct({
  request_key: Schema.String,
  session_id: Schema.String,
  title: Schema.String,
  project_path: Schema.NullOr(Schema.String),
  archived: Schema.Number,
  watching: Schema.Number,
  provider: Schema.NullOr(Schema.String),
  number: Schema.NullOr(Schema.Number),
  head_ref: Schema.NullOr(Schema.String),
  checkout_path: Schema.NullOr(Schema.String),
})

export function sessionsLinking(sql: SqlClient.SqlClient, keys: readonly string[]) {
  if (keys.length === 0) return Effect.succeed<readonly ChangeRequestLinkingSession[]>([])
  return sql`
    SELECT link.request_key, link.session_id, session.title, session.project_path,
      session.archived, (watch.session_id IS NOT NULL) AS watching, link.provider, link.number,
      CASE WHEN json_valid(link.snapshot_json)
        AND json_type(link.snapshot_json, '$.headRef') = 'text'
        THEN json_extract(link.snapshot_json, '$.headRef') END AS head_ref,
      CASE
        WHEN binding.session_id IS NULL THEN session.project_path
        WHEN workspace.kind = 'chat-folder' OR workspace.lifecycle_state <> 'ready' THEN NULL
        ELSE workspace.working_path
      END AS checkout_path
    FROM session_change_request_links AS link
    JOIN sessions AS session ON session.id = link.session_id
    LEFT JOIN session_change_request_watches AS watch
      ON watch.session_id = link.session_id AND watch.request_key = link.request_key
    LEFT JOIN session_workspace_bindings AS binding ON binding.session_id = link.session_id
    LEFT JOIN workspace_resources AS workspace ON workspace.id = binding.workspace_id
    WHERE link.dismissed_at IS NULL AND link.request_key IN ${sql.in([...keys])}
    ORDER BY link.request_key ASC, link.linked_at DESC, link.session_id ASC
  `.pipe(
    Effect.flatMap(decodeSqlRows(linkingRowSchema, 'session_change_request_links')),
    Effect.map((rows) =>
      rows.map((row) => {
        const session: ChangeRequestLinkingSession = {
          key: row.request_key,
          sessionId: SessionId(row.session_id),
          title: row.title,
          projectPath: row.project_path,
          archived: row.archived !== 0,
          watching: row.watching !== 0,
          provider: row.provider,
          number: row.number,
          headRef: row.head_ref === '' ? null : row.head_ref,
          checkoutPath: row.checkout_path,
        }
        return session
      }),
    ),
  )
}
