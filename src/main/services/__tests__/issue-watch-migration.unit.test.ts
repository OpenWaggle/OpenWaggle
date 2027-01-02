import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { ISSUE_LINK_MIGRATION } from '../issue-link-migration'
import { ISSUE_WATCH_MIGRATION } from '../issue-watch-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import {
  applyMigrations,
  insertSession,
  withMigrationDatabase,
} from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-issue-watch-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

const LINK_KEY = 'issue:gitlab.example.test/acme/widgets#7'

describe('Issue watch migration', () => {
  it('keeps id 108 right after migration 107, as the newest a Host supports', () => {
    expect(ISSUE_WATCH_MIGRATION.id).toBe(108)
    expect(APP_MIGRATIONS.indexOf(ISSUE_WATCH_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(ISSUE_LINK_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBe(ISSUE_WATCH_MIGRATION.id)
  })

  it('creates session_issue_watches when upgrading from 107, and ends a watch with its link or Session', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, ISSUE_LINK_MIGRATION.id)
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        // A database upgraded from 107 has no watches table yet.
        yield* sql.unsafe('DROP TABLE IF EXISTS session_issue_watches')
        yield* runMigrations(APP_MIGRATIONS.filter((migration) => migration.id <= 108))

        const applied = yield* sql<{ readonly id: number }>`
          SELECT id FROM _migrations WHERE id = ${ISSUE_WATCH_MIGRATION.id}
        `
        yield* insertSession(sql, 'session-a')
        yield* insertSession(sql, 'session-b')
        for (const session of ['session-a', 'session-b']) {
          yield* sql`
            INSERT INTO session_issue_links (
              session_id, issue_key, tracker, url, source, linked_at, dismissed_at, snapshot_json
            ) VALUES (
              ${session}, ${LINK_KEY}, ${'gitlab'},
              ${'https://gitlab.example.test/acme/widgets/-/issues/7'}, ${'person'}, ${100},
              ${null}, ${null}
            )
          `
          yield* sql`
            INSERT INTO session_issue_watches (
              session_id, issue_key, started_by, started_at, next_read_at, updated_at
            ) VALUES (${session}, ${LINK_KEY}, ${'person'}, ${100}, ${100}, ${100})
          `
        }
        const defaults = yield* sql<{
          readonly failed_reads: number
          readonly comment_only_wakes: number
          readonly last_read_at: number | null
        }>`
          SELECT failed_reads, comment_only_wakes, last_read_at FROM session_issue_watches
          WHERE session_id = ${'session-a'}
        `
        yield* sql`DELETE FROM session_issue_links WHERE session_id = ${'session-a'}`
        const afterUnlink = yield* sql<{ readonly session_id: string }>`
          SELECT session_id FROM session_issue_watches
        `
        yield* sql`DELETE FROM sessions WHERE id = ${'session-b'}`
        const afterDelete = yield* sql<{ readonly session_id: string }>`
          SELECT session_id FROM session_issue_watches
        `
        return { applied, defaults, afterUnlink, afterDelete }
      }),
    )

    expect(result.applied).toEqual([{ id: 108 }])
    expect(result.defaults).toEqual([
      { failed_reads: 0, comment_only_wakes: 0, last_read_at: null },
    ])
    expect(result.afterUnlink).toEqual([{ session_id: 'session-b' }])
    expect(result.afterDelete).toEqual([])
  })
})
