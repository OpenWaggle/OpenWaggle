import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SQLITE_PREPARE_CACHE_SIZE } from '../database-constants'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import {
  ORCHESTRATION_UPDATE_HISTORY_MIGRATION_ID,
  WORKSPACE_KIND_SETTING_MIGRATION_ID,
} from '../session-host-schema-identity'
import * as SqliteClient from '../sqlite-client'

function onDatabase<A>(filename: string, run: Effect.Effect<A, unknown, SqlClient.SqlClient>) {
  return Effect.runPromise(
    run.pipe(
      Effect.provide(SqliteClient.layer({ filename, prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE })),
      Effect.orDie,
    ),
  )
}

function readShape() {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const [table] = yield* sql<{ readonly sql: string }>`
      SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'session_orchestration_updates'
    `
    const ledger = yield* sql<{ readonly id: number }>`
      SELECT id FROM _migrations
      WHERE id > ${WORKSPACE_KIND_SETTING_MIGRATION_ID}
        AND id <= ${ORCHESTRATION_UPDATE_HISTORY_MIGRATION_ID}
      ORDER BY id
    `
    return { tableSql: table?.sql ?? '', ledger: ledger.map((row) => row.id) }
  })
}

// Migration 97 through the real runner (ADR 0030, amended 2026-12-14): the rebuild with foreign
// keys off on a database an earlier release left, and the skip on a fresh one.
describe('orchestration update history migration through the runner', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-migration-97-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('rebuilds a beta.54 table, keeping its updates in order and dropping the one-row key', async () => {
    const filename = path.join(root, 'before.sqlite')
    await onDatabase(
      filename,
      Effect.gen(function* () {
        yield* runMigrations(
          APP_MIGRATIONS.filter((migration) => migration.id <= WORKSPACE_KIND_SETTING_MIGRATION_ID),
        )
        const sql = yield* SqlClient.SqlClient
        // Rows only, without their Sessions: a reference broken before the rebuild stays as it was.
        yield* sql.unsafe('PRAGMA foreign_keys = OFF')
        for (const [id, state] of [
          ['update-b', 'needs_attention'],
          ['update-a', 'ready_for_review'],
        ] as const) {
          yield* sql`
            INSERT INTO session_orchestration_updates (
              id, parent_session_id, worker_session_id, delegation_id, source_run_id, state,
              summary, status, created_at
            ) VALUES (
              ${id}, ${'queen'}, ${'worker'}, ${'delegation'}, ${'run'}, ${state}, ${id},
              ${'pending'}, ${100}
            )
          `
        }
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
      }),
    )

    const after = await onDatabase(
      filename,
      Effect.gen(function* () {
        yield* runMigrations(APP_MIGRATIONS)
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ readonly id: string; readonly kind: string | null }>`
          SELECT id, kind FROM session_orchestration_updates ORDER BY created_at, rowid
        `
        return { rows, ...(yield* readShape()) }
      }),
    )

    expect(after.ledger).toEqual([97])
    expect(after.rows).toEqual([
      { id: 'update-b', kind: null },
      { id: 'update-a', kind: null },
    ])
    expect(after.tableSql).toContain('may_wake')
    expect(after.tableSql).not.toContain('UNIQUE')
  })

  it('records 97 on a fresh database, which already has the new shape', async () => {
    const fresh = await onDatabase(
      path.join(root, 'fresh.sqlite'),
      Effect.gen(function* () {
        yield* runMigrations(APP_MIGRATIONS)
        return yield* readShape()
      }),
    )

    expect(fresh.ledger).toEqual([97])
    expect(fresh.tableSql).toContain('kind TEXT')
    expect(fresh.tableSql).not.toContain('UNIQUE')
  })
})
