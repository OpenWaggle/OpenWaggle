import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from '../sqlite-client'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { runAppDatabaseMigrations } from '../database-service'
import {
  CHAT_FOLDER_ATTACHMENT_MIGRATION_ID,
  SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID,
} from '../session-host-schema-identity'

function insertAttachment(sql: SqlClient.SqlClient, id: string, kind: string) {
  return sql`
    INSERT INTO session_prepared_attachments (
      id, owner_caller_id, preparation_request_id, session_id, kind, origin, name, real_path,
      mime_type, size_bytes, source_base64, extracted_text, created_at, bound_at, expires_at,
      browser_preview_json
    ) VALUES (
      ${id}, 'caller', 'request', 's', ${kind}, 'user-file', 'budget.xlsx', '/home/budget.xlsx',
      'application/octet-stream', 3, 'YWJj', '', 1, 2, 100, ${null}
    )
  `
}

describe('Chat folder attachment migration', () => {
  it('is migration 92, which this binary supports', () => {
    expect(CHAT_FOLDER_ATTACHMENT_MIGRATION_ID).toBe(92)
    expect(APP_MIGRATIONS.map((migration) => migration.id)).toContain(
      CHAT_FOLDER_ATTACHMENT_MIGRATION_ID,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      CHAT_FOLDER_ATTACHMENT_MIGRATION_ID,
    )
  })

  it('keeps prepared attachments, accepts a copy-only file, and records Chat folder copies', async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        yield* runMigrations(
          APP_MIGRATIONS.filter((migration) => migration.id < CHAT_FOLDER_ATTACHMENT_MIGRATION_ID),
        )
        yield* sql`INSERT INTO sessions (id, pi_session_id, title, created_at, updated_at) VALUES ('s', 'pi-s', 'Chat', 1, 2)`
        yield* insertAttachment(sql, 'before', 'pdf')
        const before = yield* sql`SELECT * FROM session_prepared_attachments`
        expect((yield* Effect.result(insertAttachment(sql, 'early-file', 'file')))._tag).toBe(
          'Failure',
        )

        yield* runAppDatabaseMigrations

        expect(yield* sql`SELECT * FROM session_prepared_attachments`).toEqual(before)
        yield* insertAttachment(sql, 'copy-only', 'file')
        expect((yield* Effect.result(insertAttachment(sql, 'odd', 'video')))._tag).toBe('Failure')
        expect(
          yield* sql`SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_session_prepared_attachments_%'`,
        ).toHaveLength(3)

        yield* sql`
          INSERT INTO workspace_resources (
            id, project_path, kind, working_path, lifecycle_state, created_at, updated_at
          ) VALUES ('chat-folder', ${null}, 'chat-folder', '/home/chats/rent', 'ready', 1, 1)
        `
        yield* sql`
          INSERT INTO chat_folder_attachments (workspace_id, attachment_id, file_name, created_at)
          VALUES ('chat-folder', 'copy-only', 'budget.xlsx', 3)
        `
        expect(
          (yield* Effect.result(
            sql`INSERT INTO chat_folder_attachments (workspace_id, attachment_id, file_name, created_at)
                VALUES ('chat-folder', 'copy-only', 'budget (2).xlsx', 4)`,
          ))._tag,
        ).toBe('Failure')
        yield* sql`DELETE FROM sessions WHERE id = 's'`
        expect(yield* sql`SELECT id FROM session_prepared_attachments`).toEqual([])
        yield* sql`DELETE FROM workspace_resources WHERE id = 'chat-folder'`
        expect(yield* sql`SELECT * FROM chat_folder_attachments`).toEqual([])
        expect(yield* sql.unsafe('PRAGMA foreign_key_check')).toEqual([])
      }).pipe(Effect.provide(SqliteClient.layer({ filename: ':memory:' }))),
    )
  })
})
