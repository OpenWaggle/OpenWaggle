import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../../services/database-migration-runner'
import { APP_MIGRATIONS } from '../../services/database-migrations'
import { withMigrationDatabase } from '../../services/__tests__/database-migrations.test-harness'
import {
  attachmentBytes,
  copyUnboundAttachments,
  RETAINED_ATTACHMENT_OWNER,
} from '../parallel-waggle-attachment-copies'

const OWNER = 'gui:local-user'

/** A `session_prepared_attachments` row as SQLite returns it, keyed by column name. */
type AttachmentRow = Readonly<Record<string, string | number | bigint | Uint8Array | null>>
const ROW_COLUMNS = ['id', 'owner_caller_id', 'preparation_request_id', 'session_id', 'created_at']

let folder = ''
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-pw-attachments-'))
})
afterEach(async () => {
  await fs.rm(folder, { recursive: true, force: true })
})

const run = <A>(body: Parameters<typeof withMigrationDatabase<A>>[1]) =>
  withMigrationDatabase(folder, (sql) =>
    Effect.gen(function* () {
      yield* runMigrations(APP_MIGRATIONS)
      yield* sql`INSERT INTO session_prepared_attachments (
          id, owner_caller_id, preparation_request_id, session_id, kind, origin, name, real_path,
          mime_type, size_bytes, source_base64, extracted_text, created_at, bound_at, expires_at,
          browser_preview_json
        ) VALUES ('source-1', ${OWNER}, 'request-1', NULL, 'text', 'user-file', 'notes.txt',
          '/tmp/notes.txt', 'text/plain', 5, 'aGVsbG8=', 'hello', 1, NULL, 2, '{"title":"t"}')`
      return yield* body(sql)
    }),
  )

describe('copyUnboundAttachments', () => {
  it('copies every content column into new unbound rows, one set per copy', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        const sets = yield* copyUnboundAttachments(sql, {
          attachmentIds: ['source-1'],
          from: 'caller',
          to: 'caller',
          copies: 2,
          ownerCallerId: OWNER,
          retainedOwner: RETAINED_ATTACHMENT_OWNER,
        })
        const rows = yield* sql<AttachmentRow>`
          SELECT * FROM session_prepared_attachments WHERE id <> 'source-1' ORDER BY id`
        const [source] = yield* sql<AttachmentRow>`
          SELECT * FROM session_prepared_attachments WHERE id = 'source-1'`
        const columns = yield* sql<{ readonly name: string }>`
          SELECT name FROM pragma_table_info('session_prepared_attachments')`
        return { sets, rows, source, columns: columns.map((column) => column.name) }
      }),
    )
    expect(result.sets).toHaveLength(2)
    expect(result.rows).toHaveLength(2)
    for (const row of result.rows) {
      expect(row.owner_caller_id).toBe(OWNER)
      expect(row.session_id).toBeNull()
      expect(row.bound_at).toBeNull()
      expect(row.expires_at).not.toBeNull()
      // Whatever the table holds besides what differs per row is the source's.
      for (const column of result.columns.filter(
        (name) => !ROW_COLUMNS.includes(name) && name !== 'bound_at' && name !== 'expires_at',
      )) {
        expect([column, row[column]]).toEqual([column, result.source?.[column]])
      }
    }
    expect(new Set(result.sets.flat()).size).toBe(2)
  })

  it('keeps a retained copy for the Host with no expiry, and reads the copies back as the Host', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        const [retained] = yield* copyUnboundAttachments(sql, {
          attachmentIds: ['source-1'],
          from: 'caller',
          to: 'retained',
          copies: 1,
          ownerCallerId: OWNER,
          retainedOwner: RETAINED_ATTACHMENT_OWNER,
        })
        const rows = yield* sql<{
          readonly owner_caller_id: string
          readonly expires_at: number | null
        }>`
          SELECT owner_caller_id, expires_at FROM session_prepared_attachments WHERE id = ${retained?.[0] ?? ''}`
        const bytes = yield* attachmentBytes(sql, retained ?? [], RETAINED_ATTACHMENT_OWNER)
        const again = yield* copyUnboundAttachments(sql, {
          attachmentIds: retained ?? [],
          from: 'retained',
          to: 'caller',
          copies: 1,
          ownerCallerId: OWNER,
          retainedOwner: RETAINED_ATTACHMENT_OWNER,
        })
        return { rows, bytes, again }
      }),
    )
    expect(result.rows).toEqual([{ owner_caller_id: RETAINED_ATTACHMENT_OWNER, expires_at: null }])
    expect(result.bytes).toBe('aGVsbG8='.length)
    expect(result.again).toHaveLength(1)
  })

  it('fails on a missing attachment and copies nothing', async () => {
    const result = await run((sql) =>
      Effect.gen(function* () {
        const failure = yield* Effect.flip(
          copyUnboundAttachments(sql, {
            attachmentIds: ['source-1', 'gone'],
            from: 'caller',
            to: 'caller',
            copies: 2,
            ownerCallerId: OWNER,
            retainedOwner: RETAINED_ATTACHMENT_OWNER,
          }),
        )
        const rows = yield* sql<{
          readonly id: string
        }>`SELECT id FROM session_prepared_attachments`
        return { message: failure.message, rows }
      }),
    )
    expect(result.message).toContain('gone')
    expect(result.rows).toEqual([{ id: 'source-1' }])
  })
})
