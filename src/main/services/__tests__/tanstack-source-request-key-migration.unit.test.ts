import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION } from '../change-request-review-draft-migration'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import { TANSTACK_SOURCE_REQUEST_KEY_MIGRATION } from '../tanstack-source-request-key-migration'
import {
  applyMigrations,
  insertSession,
  withMigrationDatabase,
} from './database-migrations.test-harness'

/*
 * #702 PR 5: `linkedChangeRequestKey` lower-cases a TanStack Source key from now on. Links,
 * watches and review drafts stored under a key with capitals would no longer be found.
 */

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-source-key-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

const MIXED = 'tanstack-source:source.tanstack.com/Acme/App#7'
const FOLDED = 'tanstack-source:source.tanstack.com/acme/app#7'
const GITLAB = 'gitlab:gitlab.com/Group/App#3'

function link(
  sql: SqlClient.SqlClient,
  sessionId: string,
  key: string,
  dismissedAt: number | null,
  linkedAt = 1,
) {
  return sql`
    INSERT INTO session_change_request_links (
      session_id, request_key, provider, host, owner, repository, number, url, source, linked_at,
      dismissed_at
    ) VALUES (${sessionId}, ${key}, ${'tanstack-source'}, ${'source.tanstack.com'}, ${'Acme'},
      ${'App'}, 7, ${'https://source.tanstack.com/@Acme/App/pull/7'}, ${'person'}, ${linkedAt},
      ${dismissedAt})
  `
}

function watch(
  sql: SqlClient.SqlClient,
  sessionId: string,
  key: string,
  until = 'merged',
  updatedAt = 3,
) {
  return sql`
    INSERT INTO session_change_request_watches (
      session_id, request_key, until_condition, started_by, started_at, next_read_at, updated_at
    ) VALUES (${sessionId}, ${key}, ${until}, ${'agent'}, 1, 2, ${updatedAt})
  `
}

const ACME = 'tanstack-source:source.tanstack.com/ACME/app#7'

/** Two spellings of one request linked in s1, folded; what survives of the links and watches. */
function foldTwo(
  tmpRoot: string,
  add: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, unknown>,
) {
  return withMigrationDatabase(tmpRoot, (sql) =>
    Effect.gen(function* () {
      yield* applyMigrations(sql, CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION.id)
      yield* sql.unsafe('PRAGMA foreign_keys = ON')
      yield* insertSession(sql, 's1')
      yield* add(sql)
      yield* runMigrations(APP_MIGRATIONS)
      return {
        links:
          yield* sql`SELECT request_key, linked_at, dismissed_at FROM session_change_request_links`,
        watches:
          yield* sql`SELECT request_key, until_condition FROM session_change_request_watches`,
      }
    }),
  )
}

function draft(
  sql: SqlClient.SqlClient,
  key: string,
  body: string,
  commentId: string,
  updatedAt = 1,
) {
  return Effect.gen(function* () {
    yield* sql`
      INSERT INTO change_request_review_drafts (
        request_key, provider, host, owner, repository, number, body, updated_at
      ) VALUES (${key}, ${'tanstack-source'}, ${'source.tanstack.com'}, ${'Acme'}, ${'App'}, 7,
        ${body}, ${updatedAt})
    `
    yield* sql`
      INSERT INTO change_request_review_draft_comments (
        id, request_key, path, line, side, body, head_commit, created_at, updated_at
      ) VALUES (${commentId}, ${key}, ${'a.ts'}, 1, ${'right'}, ${'Hm.'}, ${'abc'}, 1, 1)
    `
  })
}

describe('TanStack Source request key migration', () => {
  it('is 106, after the review drafts, and within the revisions a Host supports', () => {
    expect(TANSTACK_SOURCE_REQUEST_KEY_MIGRATION.id).toBe(106)
    expect(APP_MIGRATIONS.indexOf(TANSTACK_SOURCE_REQUEST_KEY_MIGRATION)).toBe(
      APP_MIGRATIONS.indexOf(CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION) + 1,
    )
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      TANSTACK_SOURCE_REQUEST_KEY_MIGRATION.id,
    )
  })

  it('lower-cases Source keys with their watches and drafts, and leaves other keys alone', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION.id)
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        for (const id of ['s1', 's2']) yield* insertSession(sql, id)
        // s1 linked and watches it under capitals; s2 linked it under both spellings.
        yield* link(sql, 's1', MIXED, null)
        yield* watch(sql, 's1', MIXED)
        yield* link(sql, 's2', FOLDED, null)
        yield* link(sql, 's2', MIXED, 5)
        yield* link(sql, 's2', GITLAB, null)
        yield* draft(sql, MIXED, 'Mixed body', 'c1')
        yield* runMigrations(APP_MIGRATIONS)

        return {
          links: yield* sql`
            SELECT session_id, request_key, owner, dismissed_at FROM session_change_request_links
            ORDER BY session_id, request_key
          `,
          watches: yield* sql`SELECT session_id, request_key FROM session_change_request_watches`,
          drafts: yield* sql`SELECT request_key, body FROM change_request_review_drafts`,
          comments: yield* sql`SELECT id, request_key FROM change_request_review_draft_comments`,
        }
      }),
    )

    expect(result.links).toEqual([
      { session_id: 's1', request_key: FOLDED, owner: 'Acme', dismissed_at: null },
      { session_id: 's2', request_key: GITLAB, owner: 'Acme', dismissed_at: null },
      { session_id: 's2', request_key: FOLDED, owner: 'Acme', dismissed_at: null },
    ])
    expect(result.watches).toEqual([{ session_id: 's1', request_key: FOLDED }])
    expect(result.drafts).toEqual([{ request_key: FOLDED, body: 'Mixed body' }])
    expect(result.comments).toEqual([{ id: 'c1', request_key: FOLDED }])
  })

  it("moves a draft's comments into the draft the request already had under its folded key", async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION.id)
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        yield* draft(sql, FOLDED, 'Folded body', 'c1')
        yield* draft(sql, MIXED, 'Mixed body', 'c2')
        yield* runMigrations(APP_MIGRATIONS)
        return {
          drafts: yield* sql`SELECT request_key, body FROM change_request_review_drafts`,
          comments: yield* sql`
            SELECT id, request_key FROM change_request_review_draft_comments ORDER BY id
          `,
        }
      }),
    )

    expect(result.drafts).toEqual([{ request_key: FOLDED, body: 'Folded body' }])
    expect(result.comments).toEqual([
      { id: 'c1', request_key: FOLDED },
      { id: 'c2', request_key: FOLDED },
    ])
  })

  it('keeps the newest of two mixed spellings, and changes nothing when run again', async () => {
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION.id)
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        yield* insertSession(sql, 's1')
        // Linked first as Acme/App, then again as ACME/app and dismissed there.
        yield* link(sql, 's1', MIXED, null, 1)
        yield* link(sql, 's1', ACME, 9, 2)
        yield* draft(sql, ACME, 'Older body', 'c1', 1)
        yield* draft(sql, MIXED, 'Newer body', 'c2', 2)
        yield* runMigrations(APP_MIGRATIONS)
        const read = () =>
          Effect.all({
            links: sql`SELECT request_key, dismissed_at, linked_at FROM session_change_request_links`,
            drafts: sql`SELECT request_key, body FROM change_request_review_drafts`,
            comments: sql`
              SELECT id, request_key FROM change_request_review_draft_comments ORDER BY id
            `,
          })
        const first = yield* read()
        yield* TANSTACK_SOURCE_REQUEST_KEY_MIGRATION.run(sql)
        return { first, again: yield* read() }
      }),
    )

    expect(result.first).toEqual({
      links: [{ request_key: FOLDED, dismissed_at: 9, linked_at: 2 }],
      drafts: [{ request_key: FOLDED, body: 'Newer body' }],
      comments: [
        { id: 'c1', request_key: FOLDED },
        { id: 'c2', request_key: FOLDED },
      ],
    })
    expect(result.again).toEqual(result.first)
  })

  // tanstack-source-request-key-migration.ts, LINKS: ordered by `linked_at` alone, the link
  // linked at 2 won over the one dismissed at 9, and the dismissed request came back.
  it('keeps a dismissal made after the other spelling was linked', async () => {
    const result = await foldTwo(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* link(sql, 's1', MIXED, 9, 1)
        yield* link(sql, 's1', ACME, null, 2)
      }),
    )

    expect(result.links).toEqual([{ request_key: FOLDED, linked_at: 1, dismissed_at: 9 }])
  })

  it('keeps a relink made after the other spelling was dismissed', async () => {
    const result = await foldTwo(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* link(sql, 's1', MIXED, 3, 1)
        yield* link(sql, 's1', ACME, null, 5)
      }),
    )

    expect(result.links).toEqual([{ request_key: FOLDED, linked_at: 5, dismissed_at: null }])
  })

  // tanstack-source-request-key-migration.ts: the link copy kept the dismissed spelling and the
  // watch copy the other's watch, so a dismissed link was left with a watch that still woke.
  it('ends the watch of a link whose surviving spelling is dismissed', async () => {
    const result = await foldTwo(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* link(sql, 's1', MIXED, 9, 1)
        yield* link(sql, 's1', ACME, null, 5)
        yield* watch(sql, 's1', ACME)
      }),
    )

    expect(result.links).toEqual([{ request_key: FOLDED, linked_at: 1, dismissed_at: 9 }])
    expect(result.watches).toEqual([])
  })

  // WATCHES: `updated_at` is the last poll, so the watch polled last survives.
  it('keeps the watch polled last', async () => {
    const result = await foldTwo(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* link(sql, 's1', MIXED, null, 1)
        yield* link(sql, 's1', ACME, null, 2)
        yield* watch(sql, 's1', MIXED, 'checks', 5)
        yield* watch(sql, 's1', ACME, 'merged', 3)
      }),
    )

    expect(result.watches).toEqual([{ request_key: FOLDED, until_condition: 'checks' }])
  })

  it('folds a capital SQLite lower() leaves, as the lookup does', async () => {
    const accented = 'tanstack-source:source.tanstack.com/Émile/app#7'
    const result = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, CHANGE_REQUEST_REVIEW_DRAFT_MIGRATION.id)
        yield* insertSession(sql, 's1')
        yield* link(sql, 's1', accented, null)
        yield* runMigrations(APP_MIGRATIONS)
        return yield* sql`SELECT request_key FROM session_change_request_links`
      }),
    )

    expect(result).toEqual([{ request_key: accented.toLowerCase() }])
  })
})
