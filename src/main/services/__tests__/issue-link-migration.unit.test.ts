import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { ISSUE_LINK_MIGRATION } from '../issue-link-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import { TANSTACK_SOURCE_REQUEST_KEY_MIGRATION } from '../tanstack-source-request-key-migration'
import {
  applyMigrations,
  insertSession,
  withMigrationDatabase,
} from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-issue-link-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

describe('Linked issue migration', () => {
  it('keeps id 107 right after migration 106, within the range a Host supports', () => {
    expect(ISSUE_LINK_MIGRATION.id).toBe(107)
    expect(APP_MIGRATIONS.indexOf(ISSUE_LINK_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(TANSTACK_SOURCE_REQUEST_KEY_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(ISSUE_LINK_MIGRATION.id)
  })

  it('creates session_issue_links and its index when upgrading from 106, and cascades on delete', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, TANSTACK_SOURCE_REQUEST_KEY_MIGRATION.id)
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        // A database upgraded from 106 has no issue links table yet.
        yield* sql.unsafe('DROP TABLE session_issue_links')

        yield* runMigrations(APP_MIGRATIONS.filter((migration) => migration.id <= 107))

        const indexes = yield* sql<{ readonly name: string }>`
          SELECT name FROM pragma_index_list('session_issue_links')
          WHERE origin = 'c'
        `
        const applied = yield* sql<{ readonly id: number }>`
          SELECT id FROM _migrations WHERE id = ${ISSUE_LINK_MIGRATION.id}
        `

        yield* insertSession(sql, 'session-a')
        yield* sql`
          INSERT INTO session_issue_links (
            session_id, issue_key, tracker, url, source, linked_at, dismissed_at, snapshot_json
          ) VALUES (
            ${'session-a'}, ${'github:github.com/acme/widgets#42'}, ${'github'},
            ${'https://github.com/acme/widgets/issues/42'}, ${'person'}, ${100}, ${null}, ${null}
          )
        `
        yield* sql`DELETE FROM sessions WHERE id = ${'session-a'}`
        const remaining = yield* sql<{ readonly session_id: string }>`
          SELECT session_id FROM session_issue_links
        `
        return { indexes, applied, remaining }
      }),
    )

    expect(result.indexes).toEqual([{ name: 'idx_session_issue_links_issue' }])
    expect(result.applied).toEqual([{ id: 107 }])
    expect(result.remaining).toEqual([])
  })
})
