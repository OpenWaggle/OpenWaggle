import fs from 'node:fs/promises'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { SQLITE_PREPARE_CACHE_SIZE } from '../../services/database-constants'
import { runMigrations } from '../../services/database-migration-runner'
import { APP_MIGRATIONS } from '../../services/database-migrations'
import { SESSION_PROJECT_MOVE_MIGRATION_ID } from '../../services/session-host-schema-identity'
import * as SqliteClient from '../../services/sqlite-client'
import { LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY } from '../../services/workspace-kind-setting-migration'
import { SETTINGS_KEY_DEFAULT_WORKSPACE_KIND } from '../settings/keys'
import { installSettingsStoreTestLifecycle, loadSettingsModule } from './settings-test-harness'

/** The newest migration 1.0.0-beta.52 and beta.53 apply; both refuse a ledger above it. */
const BETA_52_LAST_MIGRATION_ID = SESSION_PROJECT_MOVE_MIGRATION_ID

/** One saved setting: its key and the value the settings store saved as JSON. */
type SavedSetting = readonly [key: string, value: unknown]

/**
 * Settings a beta.52 person who changed a few preferences has saved, beside the Workspace kind,
 * in the shapes beta.52 wrote them.
 */
const BETA_52_SETTINGS: readonly SavedSetting[] = [
  ['selectedModel', 'anthropic/claude-sonnet-4-5'],
  ['favoriteModels', ['anthropic/claude-sonnet-4-5', 'openai/gpt-5']],
  ['projectPath', '/Users/someone/code/app'],
  ['recentProjects', ['/Users/someone/code/app', '/Users/someone/code/site']],
  ['projectDisplayNames', { '/Users/someone/code/app': 'App' }],
  ['updateChannel', 'beta'],
  ['defaultAuthorizationMode', 'ask-for-approval'],
  ['automaticWorktreeRemoval', { enabled: true, archivedDays: 14 }],
  ['diffView', 'split'],
  ['multiAgentEnabled', true],
  ['multiAgentEnabledByProject', { '/Users/someone/code/site': false }],
]

/**
 * The settings database as 1.0.0-beta.52 left it: every migration up to 94 applied, so the
 * terminal ownership journal (95) and the default Workspace kind copy (96) are both pending,
 * and `rows` saved in its settings table. The next open applies them, as the first start after
 * an update does.
 */
async function seedBeta52Profile(rows: readonly SavedSetting[]) {
  const { disposeAppRuntime, resetAppRuntimeForTests } = await import('../../runtime')
  const { appPaths } = await import('../../host-shell/app-paths')
  await disposeAppRuntime()
  const directory = path.join(appPaths.userData(), 'session-host')
  await fs.rm(directory, { recursive: true, force: true })
  await fs.mkdir(directory, { recursive: true })
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* runMigrations(
        APP_MIGRATIONS.filter((migration) => migration.id <= BETA_52_LAST_MIGRATION_ID),
      )
      const sql = yield* SqlClient.SqlClient
      for (const [key, value] of rows) {
        yield* sql`
          INSERT INTO settings_store (key, value_json, updated_at)
          VALUES (${key}, ${JSON.stringify(value)}, ${1})
        `
      }
    }).pipe(
      Effect.provide(
        SqliteClient.layer({
          filename: path.join(directory, 'session-host.sqlite'),
          prepareCacheSize: SQLITE_PREPARE_CACHE_SIZE,
        }),
      ),
      Effect.orDie,
    ),
  )
  await resetAppRuntimeForTests()
}

async function readLedgerIds() {
  const { runAppEffect } = await import('../../runtime')
  return runAppEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{ readonly id: number }>`
        SELECT id FROM _migrations WHERE id > ${BETA_52_LAST_MIGRATION_ID} ORDER BY id
      `
      return rows.map((row) => row.id)
    }),
  )
}

async function readSavedRows() {
  const { runAppEffect } = await import('../../runtime')
  return runAppEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql<{ readonly key: string; readonly value_json: string }>`
        SELECT key, value_json FROM settings_store
        WHERE key IN ${sql.in([LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, SETTINGS_KEY_DEFAULT_WORKSPACE_KIND])}
        ORDER BY key
      `
    }),
  )
}

describe('default Workspace kind saved by an older release', () => {
  installSettingsStoreTestLifecycle()

  it('loads a beta.52 worktree choice under the new key and keeps the old key', async () => {
    await seedBeta52Profile([
      ...BETA_52_SETTINGS,
      [LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, 'worktree'],
    ])

    const { getSettings } = await loadSettingsModule()

    // 97 rebuilds the orchestration updates (ADR 0030, amended 2026-12-14) on the same profile,
    // 98 journals a kept worktree's path (#634), 99 turns on extensions the person never turned
    // off (ADR 0096), 100 records sender-declared report wake, 101 links the change requests a
    // Session created, 102 adds Parallel Waggle's groups (ADR 0100), 103 adds Change request
    // watches, 104 records a group's Authorization ceiling (ADR 0106), 105 adds the Pull
    // requests page's review drafts (ADR 0108), 106 lower-cases TanStack Source request keys,
    // 107 adds linked issues (`session_issue_links`, #702), and 108 adds their watches
    // (`session_issue_watches`).
    await expect(readLedgerIds()).resolves.toEqual([
      95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108,
    ])
    expect(getSettings().defaultWorkspaceKind).toBe('worktree')
    expect(getSettings().updateChannel).toBe('beta')
    expect(getSettings().defaultAuthorizationMode).toBe('ask-for-approval')
    expect(getSettings().projectPath).toBe('/Users/someone/code/app')
    expect(getSettings().favoriteModels).toEqual(['anthropic/claude-sonnet-4-5', 'openai/gpt-5'])
    // A copy, not a move: the old row stays until the 1.0 cleanup removes it.
    await expect(readSavedRows()).resolves.toEqual([
      { key: LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, value_json: '"worktree"' },
      { key: SETTINGS_KEY_DEFAULT_WORKSPACE_KIND, value_json: '"worktree"' },
    ])
  })

  it('keeps a value already saved under the new key', async () => {
    await seedBeta52Profile([
      ...BETA_52_SETTINGS,
      [LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, 'worktree'],
      [SETTINGS_KEY_DEFAULT_WORKSPACE_KIND, 'local'],
    ])

    const { getSettings } = await loadSettingsModule()

    expect(getSettings().defaultWorkspaceKind).toBe('local')
  })

  it('uses the local default when neither key was saved', async () => {
    await seedBeta52Profile(BETA_52_SETTINGS)

    const { getSettings } = await loadSettingsModule()

    expect(getSettings().defaultWorkspaceKind).toBe('local')
  })
})
