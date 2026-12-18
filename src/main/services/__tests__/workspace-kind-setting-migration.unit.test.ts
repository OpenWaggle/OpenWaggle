import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import {
  LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY,
  WORKSPACE_KIND_SETTING_MIGRATION,
} from '../workspace-kind-setting-migration'
import { withMigrationDatabase } from './database-migrations.test-harness'

const SETTINGS_TABLE = `
  CREATE TABLE settings_store (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )
`

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-workspace-kind-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

function migrateSettings(rows: readonly (readonly [string, string])[]) {
  return withMigrationDatabase(tmpRoot, (sql) =>
    Effect.gen(function* () {
      yield* sql.unsafe(SETTINGS_TABLE)
      for (const [key, valueJson] of rows) {
        yield* sql`
          INSERT INTO settings_store (key, value_json, updated_at)
          VALUES (${key}, ${valueJson}, ${7})
        `
      }
      yield* runMigrations([WORKSPACE_KIND_SETTING_MIGRATION])
      return yield* sql<{
        readonly key: string
        readonly value_json: string
        readonly updated_at: number
      }>`
        SELECT key, value_json, updated_at FROM settings_store ORDER BY key
      `
    }),
  )
}

describe('default Workspace kind setting migration', () => {
  it('is migration 96, right before the orchestration update history', () => {
    // 95 belongs to package B of PR 1 (#597); this migration takes the id after it.
    expect(WORKSPACE_KIND_SETTING_MIGRATION.id).toBe(96)
    const next = APP_MIGRATIONS[APP_MIGRATIONS.indexOf(WORKSPACE_KIND_SETTING_MIGRATION) + 1]
    expect(next?.name).toBe('orchestration-update-history')
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThan(
      WORKSPACE_KIND_SETTING_MIGRATION.id,
    )
  })

  it('copies the old key to the new one and keeps the old key', async () => {
    await expect(
      migrateSettings([[LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, '"worktree"']]),
    ).resolves.toEqual([
      { key: LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, value_json: '"worktree"', updated_at: 7 },
      { key: 'defaultWorkspaceKind', value_json: '"worktree"', updated_at: 7 },
    ])
  })

  it('keeps a value already saved under the new key', async () => {
    await expect(
      migrateSettings([
        [LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, '"worktree"'],
        ['defaultWorkspaceKind', '"local"'],
      ]),
    ).resolves.toContainEqual({ key: 'defaultWorkspaceKind', value_json: '"local"', updated_at: 7 })
  })

  it('writes nothing when the old key was never saved', async () => {
    await expect(migrateSettings([['updateChannel', '"beta"']])).resolves.toEqual([
      { key: 'updateChannel', value_json: '"beta"', updated_at: 7 },
    ])
  })

  it('does nothing on a database without a settings table', async () => {
    const tables = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* runMigrations([WORKSPACE_KIND_SETTING_MIGRATION])
        return yield* sql<{ readonly name: string }>`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings_store'
        `
      }),
    )
    expect(tables).toEqual([])
  })
})
