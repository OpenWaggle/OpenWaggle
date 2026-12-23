import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CHANGE_REQUEST_WATCH_MIGRATION } from '../change-request-watch-migration'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { PARALLEL_WAGGLE_GROUP_MIGRATION } from '../parallel-waggle-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import {
  applyMigrations,
  insertSession,
  withMigrationDatabase,
} from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-change-request-watch-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

describe('Change request watch migration', () => {
  it("keeps id 103 right after Parallel Waggle's groups, within the range a Host supports", () => {
    expect(CHANGE_REQUEST_WATCH_MIGRATION.id).toBe(103)
    expect(APP_MIGRATIONS.indexOf(CHANGE_REQUEST_WATCH_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(PARALLEL_WAGGLE_GROUP_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      CHANGE_REQUEST_WATCH_MIGRATION.id,
    )
  })

  it('creates the watch tables on a database at 102, and they go with the link and the Session', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, PARALLEL_WAGGLE_GROUP_MIGRATION.id)
        // A database upgraded from 102 has neither table: the fresh schema of the harness does.
        yield* sql.unsafe('DROP TABLE session_change_request_watches')
        yield* sql.unsafe('DROP TABLE change_request_watch_wakes')
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        yield* runMigrations(APP_MIGRATIONS.filter((migration) => migration.id <= 103))

        for (const id of ['watching', 'kept']) {
          yield* insertSession(sql, id)
          yield* sql`
            INSERT INTO session_change_request_links (
              session_id, request_key, url, source, linked_at
            ) VALUES (${id}, ${'github:github.com/o/r#7'}, ${'https://github.com/o/r/pull/7'},
              ${'person'}, ${1})
          `
          yield* sql`
            INSERT INTO session_change_request_watches (
              session_id, request_key, until_condition, started_by, started_at, next_read_at,
              updated_at
            ) VALUES (${id}, ${'github:github.com/o/r#7'}, ${'closed'}, ${'person'}, 1, 1, 1)
          `
          yield* sql`
            INSERT INTO change_request_watch_wakes (idempotency_key, session_id, origin_json, created_at)
            VALUES (${`wake-${id}`}, ${id}, ${'{}'}, 1)
          `
        }
        yield* sql`DELETE FROM sessions WHERE id = ${'watching'}`
        const watches = yield* sql<{ readonly session_id: string }>`
          SELECT session_id FROM session_change_request_watches
        `
        const wakes = yield* sql<{ readonly session_id: string }>`
          SELECT session_id FROM change_request_watch_wakes
        `
        const applied = yield* sql<{ readonly id: number }>`
          SELECT id FROM _migrations WHERE id = ${CHANGE_REQUEST_WATCH_MIGRATION.id}
        `
        return { watches, wakes, applied }
      }),
    )

    expect(result.watches).toEqual([{ session_id: 'kept' }])
    expect(result.wakes).toEqual([{ session_id: 'kept' }])
    expect(result.applied).toEqual([{ id: 103 }])
  })
})
