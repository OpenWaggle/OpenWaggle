import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION,
  ifNotExists,
} from '../change-request-review-draft-migration'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION } from '../parallel-waggle-group-ceiling-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import { applyMigrations, withMigrationDatabase } from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-review-draft-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

/** The draft tables and their index as SQLite stores them. */
function draftSchema(sql: SqlClient.SqlClient) {
  return sql<{ readonly type: string; readonly name: string; readonly sql: string | null }>`
    SELECT type, name, sql FROM sqlite_master
    WHERE tbl_name LIKE 'change_request_review_draft%'
    ORDER BY name
  `
}

describe('Review draft migration', () => {
  it('keeps id 105 right after the group ceiling, as the newest a Host supports', () => {
    expect(CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION.id).toBe(105)
    expect(APP_MIGRATIONS.indexOf(CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBe(CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION.id)
  })

  it('creates on a database at 104 the tables a fresh one has, and comments go with their draft', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, PARALLEL_WAGGLE_GROUP_CEILING_MIGRATION.id)
        // The harness starts from the fresh target schema, which already has the tables.
        const fresh = yield* draftSchema(sql)
        yield* sql.unsafe('DROP TABLE change_request_review_draft_comments')
        yield* sql.unsafe('DROP TABLE change_request_review_drafts')
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        yield* runMigrations(APP_MIGRATIONS)
        const migrated = yield* draftSchema(sql)

        yield* sql`
          INSERT INTO change_request_review_drafts (
            request_key, provider, host, owner, repository, number, updated_at
          ) VALUES (${'github:github.com/o/r#7'}, ${'github'}, ${'github.com'}, ${'o'}, ${'r'}, 7, 1)
        `
        yield* sql`
          INSERT INTO change_request_review_draft_comments (
            id, request_key, path, line, side, body, head_commit, created_at, updated_at
          ) VALUES (${'c1'}, ${'github:github.com/o/r#7'}, ${'a.ts'}, 1, ${'right'}, ${'Hm.'},
            ${'abc'}, 1, 1)
        `
        yield* sql`DELETE FROM change_request_review_drafts`
        const comments = yield* sql`SELECT id FROM change_request_review_draft_comments`
        const applied = yield* sql<{ readonly id: number }>`
          SELECT id FROM _migrations WHERE id = ${CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION.id}
        `
        return { fresh, migrated, comments, applied }
      }),
    )

    expect(result.fresh.map((row) => row.name)).toEqual([
      'change_request_review_draft_comments',
      'change_request_review_drafts',
      'idx_change_request_review_draft_comments_draft',
      'sqlite_autoindex_change_request_review_draft_comments_1',
      'sqlite_autoindex_change_request_review_drafts_1',
    ])
    expect(result.migrated).toEqual(result.fresh)
    expect(result.comments).toEqual([])
    expect(result.applied).toEqual([{ id: 105 }])
  })
})

// change-request-review-draft-migration.ts matched `CREATE TABLE` and `CREATE INDEX` only, so a
// unique index added to the target schema would fail on a database that has it.
describe("migration 105's statements", () => {
  it('leave every table and index already there as it is, a unique index too', () => {
    expect(
      ['CREATE TABLE t (a)', '\n  CREATE INDEX i ON t (a)', '  CREATE UNIQUE INDEX u ON t (a)'].map(
        ifNotExists,
      ),
    ).toEqual([
      'CREATE TABLE IF NOT EXISTS t (a)',
      'CREATE INDEX IF NOT EXISTS i ON t (a)',
      'CREATE UNIQUE INDEX IF NOT EXISTS u ON t (a)',
    ])
  })
})
