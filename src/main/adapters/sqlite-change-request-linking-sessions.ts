import { Schema } from '@shared/schema'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { decodeSqlRows } from './sqlite-row-schema'

/* The Sessions that link each of a list's requests, with what a row shows of them (story 37). */

/** One Session that links a request, as the Pull requests page's rows name it. */
interface ChangeRequestLinkingSession {
  readonly key: string
  readonly sessionId: SessionId
  readonly title: string
  readonly projectPath: string | null
  readonly archived: boolean
  readonly watching: boolean
}

const linkingRowSchema = Schema.Struct({
  request_key: Schema.String,
  session_id: Schema.String,
  title: Schema.String,
  project_path: Schema.NullOr(Schema.String),
  archived: Schema.Number,
  watching: Schema.Number,
})

export function sessionsLinking(sql: SqlClient.SqlClient, keys: readonly string[]) {
  if (keys.length === 0) return Effect.succeed<readonly ChangeRequestLinkingSession[]>([])
  return sql`
    SELECT link.request_key, link.session_id, session.title, session.project_path,
      session.archived, (watch.session_id IS NOT NULL) AS watching
    FROM session_change_request_links AS link
    JOIN sessions AS session ON session.id = link.session_id
    LEFT JOIN session_change_request_watches AS watch
      ON watch.session_id = link.session_id AND watch.request_key = link.request_key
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
        }
        return session
      }),
    ),
  )
}
