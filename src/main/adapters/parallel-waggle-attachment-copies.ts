/**
 * Copies of a Parallel Waggle prompt's attachments (ADR 0100). An attachment binds to one Session,
 * so a message sent to N Attempts needs N copies of its attachments. The group also keeps one
 * retained copy, owned by the Host and never expiring, so an Attempt added later gets the same
 * prompt; it is deleted when the group ends.
 */
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { UNBOUND_ATTACHMENT_TTL_MS } from './session-control-attachment-service'

/** The owner of a group's retained attachment copies: the Host, not a caller. */
export const RETAINED_ATTACHMENT_OWNER = 'host:parallel-waggle'

export interface AttachmentCopyInput {
  readonly attachmentIds: readonly string[]
  readonly from: 'caller' | 'retained'
  readonly to: 'caller' | 'retained'
  readonly copies: number
  readonly ownerCallerId: string
  readonly retainedOwner: string
}

/** The stored size of the attachments, which each copy adds again. */
export function attachmentBytes(
  sql: SqlClient.SqlClient,
  attachmentIds: readonly string[],
  ownerCallerId: string,
) {
  if (attachmentIds.length === 0) return Effect.succeed(0)
  return sql<{ readonly bytes: number }>`
    SELECT COALESCE(SUM(LENGTH(source_base64)), 0) AS bytes FROM session_prepared_attachments
    WHERE id IN ${sql.in(attachmentIds)} AND owner_caller_id = ${ownerCallerId}
  `.pipe(Effect.map((rows) => rows[0]?.bytes ?? 0))
}

/** What differs from row to row; every other column is the attachment's own content. */
const PER_ROW_COLUMNS = new Set([
  'id',
  'owner_caller_id',
  'preparation_request_id',
  'session_id',
  'created_at',
  'bound_at',
  'expires_at',
])

/**
 * The attachment content columns, read from the table so a column added later is copied too and
 * no list here can fall behind it. The names come from SQLite, not from a caller.
 */
function contentColumns(sql: SqlClient.SqlClient) {
  return sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('session_prepared_attachments')`.pipe(
    Effect.map((rows) =>
      rows
        .map((row) => row.name)
        .filter((name) => !PER_ROW_COLUMNS.has(name))
        .map((name) => `"${name.replaceAll('"', '""')}"`)
        .join(', '),
    ),
  )
}

/**
 * `copies` sets of new unbound rows, one per requested copy, in the order of `attachmentIds`. A
 * missing attachment fails the call and copies nothing.
 */
export function copyUnboundAttachments(sql: SqlClient.SqlClient, input: AttachmentCopyInput) {
  const fromOwner = input.from === 'caller' ? input.ownerCallerId : input.retainedOwner
  const toOwner = input.to === 'caller' ? input.ownerCallerId : input.retainedOwner
  return sql.withTransaction(
    Effect.gen(function* () {
      const found = yield* sql<{ readonly id: string }>`
        SELECT id FROM session_prepared_attachments
        WHERE id IN ${sql.in(input.attachmentIds)} AND owner_caller_id = ${fromOwner}
      `
      const present = new Set(found.map((row) => row.id))
      const missing = input.attachmentIds.find((id) => !present.has(id))
      if (missing !== undefined) {
        return yield* Effect.fail(new Error(`Attachment capability was not found: ${missing}`))
      }
      const columns = sql.unsafe(yield* contentColumns(sql))
      const now = Date.now()
      const expiresAt = input.to === 'retained' ? null : now + UNBOUND_ATTACHMENT_TTL_MS
      const sets: (readonly string[])[] = []
      for (let copy = 0; copy < input.copies; copy += 1) {
        const requestId = globalThis.crypto.randomUUID()
        const ids: string[] = []
        for (const sourceId of input.attachmentIds) {
          const id = `attachment-${globalThis.crypto.randomUUID()}`
          ids.push(id)
          yield* sql`INSERT INTO session_prepared_attachments (
              id, owner_caller_id, preparation_request_id, session_id, created_at, bound_at,
              expires_at, ${columns}
            )
            SELECT ${id}, ${toOwner}, ${requestId}, NULL, ${now}, NULL, ${expiresAt}, ${columns}
            FROM session_prepared_attachments
            WHERE id = ${sourceId} AND owner_caller_id = ${fromOwner}`
        }
        sets.push(ids)
      }
      return sets
    }),
  )
}
