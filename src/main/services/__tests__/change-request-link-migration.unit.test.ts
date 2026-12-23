import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CHANGE_REQUEST_LINK_MIGRATION } from '../change-request-link-migration'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { REPORT_WAKE_MIGRATION } from '../report-wake-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import {
  applyMigrations,
  insertSession,
  withMigrationDatabase,
} from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-change-request-link-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

interface Output {
  readonly id: string
  readonly sessionId: string
  readonly kind?: string
  readonly locator: string
  readonly isOutput?: boolean
  readonly at: number
}

function insertOutput(sql: SqlClient.SqlClient, output: Output) {
  return sql`
    INSERT INTO session_resources (
      id, session_id, canonical_key, kind, title, mime_type, locator, managed_path,
      available, is_source, is_output, created_at, updated_at
    ) VALUES (
      ${output.id}, ${output.sessionId}, ${`url:${output.locator}`},
      ${output.kind ?? 'change-request'}, ${`Title ${output.id}`}, ${null}, ${output.locator},
      ${null}, ${1}, ${output.isOutput === false ? 1 : 0}, ${output.isOutput === false ? 0 : 1},
      ${output.at}, ${output.at}
    )
  `
}

interface LinkRow {
  readonly session_id: string
  readonly request_key: string
  readonly provider: string | null
  readonly url: string
  readonly source: string
  readonly linked_at: number
  readonly snapshot_json: string | null
}

describe('Linked change request migration', () => {
  it('keeps id 101 right after report wake, within the range a Host supports', () => {
    expect(CHANGE_REQUEST_LINK_MIGRATION.id).toBe(101)
    expect(APP_MIGRATIONS.indexOf(CHANGE_REQUEST_LINK_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(REPORT_WAKE_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      CHANGE_REQUEST_LINK_MIGRATION.id,
    )
  })

  it('creates the table on a database at 100 that never had it, before the backfill', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, REPORT_WAKE_MIGRATION.id)
        // A database upgraded from 100 has no links table: the fresh schema of the harness does.
        yield* sql.unsafe('DROP TABLE session_change_request_links')
        yield* insertSession(sql, 'upgraded')
        yield* insertOutput(sql, {
          id: 'created',
          sessionId: 'upgraded',
          locator: 'https://github.com/o/r/pull/7',
          at: 5,
        })

        yield* runMigrations(APP_MIGRATIONS.filter((migration) => migration.id <= 101))

        const links = yield* sql<{ readonly request_key: string }>`
          SELECT request_key FROM session_change_request_links
        `
        const indexes = yield* sql<{ readonly name: string }>`
          SELECT name FROM pragma_index_list('session_change_request_links')
          WHERE origin = 'c'
        `
        const applied = yield* sql<{ readonly id: number }>`
          SELECT id FROM _migrations WHERE id = ${CHANGE_REQUEST_LINK_MIGRATION.id}
        `
        return { links, indexes, applied }
      }),
    )

    expect(result.links).toEqual([{ request_key: 'github:github.com/o/r#7' }])
    expect(result.indexes).toEqual([{ name: 'idx_session_change_request_links_request' }])
    expect(result.applied).toEqual([{ id: 101 }])
  })

  it('links the change requests a Session created as Outputs, and forgets them with it', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, REPORT_WAKE_MIGRATION.id)
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        yield* insertSession(sql, 'composer')
        yield* insertSession(sql, 'busy')
        const outputs: Output[] = [
          {
            id: 'github',
            sessionId: 'composer',
            locator: 'https://github.com/o/r/pull/12',
            at: 10,
          },
          {
            id: 'unknown-host',
            sessionId: 'composer',
            locator: 'https://forge.example.com/o/r/pulls/3',
            at: 20,
          },
          // A request the Session only read, not one it created.
          {
            id: 'read',
            sessionId: 'composer',
            locator: 'https://github.com/o/r/pull/99',
            isOutput: false,
            at: 30,
          },
          { id: 'commit', sessionId: 'composer', kind: 'commit', locator: 'abc', at: 40 },
          ...Array.from({ length: 51 }, (_, index) => ({
            id: `busy-${index}`,
            sessionId: 'busy',
            locator: `https://github.com/o/r/pull/${index + 1}`,
            at: index,
          })),
        ]
        for (const output of outputs) yield* insertOutput(sql, output)

        yield* runMigrations([CHANGE_REQUEST_LINK_MIGRATION])

        const composer = yield* sql<LinkRow>`
          SELECT session_id, request_key, provider, url, source, linked_at, snapshot_json
          FROM session_change_request_links WHERE session_id = ${'composer'}
          ORDER BY linked_at
        `
        const busy = yield* sql<{ readonly url: string }>`
          SELECT url FROM session_change_request_links WHERE session_id = ${'busy'}
        `
        yield* sql`DELETE FROM sessions WHERE id = ${'composer'}`
        const afterDelete = yield* sql<{ readonly session_id: string }>`
          SELECT DISTINCT session_id FROM session_change_request_links
        `
        return { composer, busy, afterDelete }
      }),
    )

    expect(result.composer).toEqual([
      {
        session_id: 'composer',
        request_key: 'github:github.com/o/r#12',
        provider: 'github',
        url: 'https://github.com/o/r/pull/12',
        source: 'composer',
        linked_at: 10,
        snapshot_json: expect.stringContaining('"title":"Title github"'),
      },
      {
        session_id: 'composer',
        request_key: 'url:https://forge.example.com/o/r/pulls/3',
        provider: null,
        url: 'https://forge.example.com/o/r/pulls/3',
        source: 'composer',
        linked_at: 20,
        snapshot_json: expect.stringContaining('"title":"Title unknown-host"'),
      },
    ])
    // The cap of 50 keeps the newest, as the Change request inspector read them.
    expect(result.busy).toHaveLength(50)
    expect(result.busy.map((row) => row.url)).not.toContain('https://github.com/o/r/pull/1')
    expect(result.afterDelete).toEqual([{ session_id: 'busy' }])
  })
})
