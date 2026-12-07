import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { WORKSPACE_KIND_SETTING_MIGRATION_ID } from '../../services/session-host-schema-identity'
import { LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY } from '../../services/workspace-kind-setting-migration'
import { SETTINGS_KEY_DEFAULT_WORKSPACE_KIND } from '../settings/keys'
import { installSettingsStoreTestLifecycle, loadSettingsModule } from './settings-test-harness'

/** One saved setting: its key and its string value, saved as JSON like the settings store does. */
type SavedStringSetting = readonly [key: string, value: string]

/**
 * A settings database as 1.0.0-beta.52 left it: the default Workspace kind saved under its old
 * key, beside other settings, and the copy to the new key not yet applied.
 */
async function seedBeta52Profile(rows: readonly SavedStringSetting[]) {
  const { resetAppRuntimeForTests, runAppEffect } = await import('../../runtime')
  await runAppEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`DELETE FROM settings_store`
      for (const [key, value] of rows) {
        yield* sql`
          INSERT INTO settings_store (key, value_json, updated_at)
          VALUES (${key}, ${JSON.stringify(value)}, ${1})
        `
      }
      yield* sql`DELETE FROM _migrations WHERE id = ${WORKSPACE_KIND_SETTING_MIGRATION_ID}`
    }),
  )
  // The next database open applies the pending migration, as the first start after an update does.
  await resetAppRuntimeForTests()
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
      [LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, 'worktree'],
      ['defaultAuthorizationMode', 'ask-for-approval'],
      ['updateChannel', 'beta'],
    ])

    const { getSettings } = await loadSettingsModule()

    expect(getSettings().defaultWorkspaceKind).toBe('worktree')
    expect(getSettings().updateChannel).toBe('beta')
    // The old key stays until the 1.0 cleanup, so an older app still reads the choice.
    await expect(readSavedRows()).resolves.toEqual([
      { key: LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, value_json: '"worktree"' },
      { key: SETTINGS_KEY_DEFAULT_WORKSPACE_KIND, value_json: '"worktree"' },
    ])
  })

  it('keeps a value already saved under the new key', async () => {
    await seedBeta52Profile([
      [LEGACY_DEFAULT_WORKSPACE_KIND_SETTINGS_KEY, 'worktree'],
      [SETTINGS_KEY_DEFAULT_WORKSPACE_KIND, 'local'],
    ])

    const { getSettings } = await loadSettingsModule()

    expect(getSettings().defaultWorkspaceKind).toBe('local')
  })

  it('uses the local default when neither key was saved', async () => {
    await seedBeta52Profile([['updateChannel', 'stable']])

    const { getSettings } = await loadSettingsModule()

    expect(getSettings().defaultWorkspaceKind).toBe('local')
  })
})
