import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { describe, expect, it } from 'vitest'
import {
  collectInitialDefaultWrites,
  withInitialMemorySetup,
} from '../settings/initial-default-writes'
import {
  installSettingsStoreTestLifecycle,
  loadSettingsModule,
  writeRawSetting,
} from './settings-test-harness'

/** Starts the app again on the same database, as the next launch does. */
async function restart() {
  const { flushSettingsStoreForTests, initializeSettingsStore, resetSettingsStoreForTests } =
    await import('../settings')
  await flushSettingsStoreForTests()
  await resetSettingsStoreForTests()
  await initializeSettingsStore()
}

/** A Session saved by an earlier version, as an upgraded profile holds. */
async function seedSession(id: string) {
  const { runAppEffect } = await import('../../runtime')
  await runAppEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        INSERT INTO sessions (id, pi_session_id, title, created_at, updated_at)
        VALUES (${id}, ${`pi-${id}`}, 'Earlier Session', 1, 1)
      `
    }),
  )
}

/** Makes every settings write fail, as a locked or full disk would. */
async function refuseSettingsWrites() {
  const { runAppEffect } = await import('../../runtime')
  await runAppEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`
        CREATE TRIGGER refuse_settings_writes BEFORE INSERT ON settings_store
        BEGIN SELECT RAISE(ABORT, 'settings writes refused'); END
      `)
    }),
  )
}

async function savedMemoryRows() {
  const { runAppEffect } = await import('../../runtime')
  return runAppEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{ readonly key: string; readonly value_json: string }>`
        SELECT key, value_json FROM settings_store
        WHERE key IN ('memoryInChats', 'memoryPersonalNotesInProjects', 'memoryExistingUserSetup')
        ORDER BY key
      `
      return Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value_json)]))
    }),
  )
}

const NEW_USER = {
  memoryInChats: true,
  memoryPersonalNotesInProjects: true,
  memoryExistingUserSetup: 'not-needed',
}

const EXISTING_USER = {
  memoryInChats: false,
  memoryPersonalNotesInProjects: false,
  memoryExistingUserSetup: 'pending',
}

/** #622 decision 17: who counts as a new user when Memory ships, decided once per profile. */
describe('Memory first-time choice', () => {
  it('turns notes on for a new profile, with no dialog', () => {
    expect(withInitialMemorySetup({}, 'new')).toEqual(NEW_USER)
  })

  it('keeps notes off for a profile with Sessions and asks once', () => {
    expect(withInitialMemorySetup({ diffView: 'split' }, 'existing')).toEqual({
      diffView: 'split',
      ...EXISTING_USER,
    })
  })

  it('keeps a switch saved before Memory shipped and shows no dialog', () => {
    expect(withInitialMemorySetup({ memoryInChats: false }, 'existing')).toEqual({
      memoryInChats: false,
      memoryExistingUserSetup: 'not-needed',
    })
  })

  it('leaves a saved choice alone', () => {
    const stored = { memoryExistingUserSetup: 'answered', memoryInChats: true }
    expect(withInitialMemorySetup(stored, 'existing')).toBe(stored)
    expect(
      collectInitialDefaultWrites(stored, DEFAULT_SETTINGS).filter((write) =>
        write.key.startsWith('memory'),
      ),
    ).toEqual([])
  })

  it('saves only the keys still unsaved', () => {
    const writes = collectInitialDefaultWrites(
      { memoryInChats: false },
      {
        ...DEFAULT_SETTINGS,
        memoryInChats: false,
      },
    ).filter((write) => write.key.startsWith('memory'))
    expect(writes).toEqual([
      { key: 'memoryPersonalNotesInProjects', value: true },
      { key: 'memoryExistingUserSetup', value: 'not-needed' },
    ])
  })
})

describe('Memory first-time choice in the settings store', () => {
  installSettingsStoreTestLifecycle()

  it('turns notes on for a fresh profile and saves it', async () => {
    const { flushSettingsStoreForTests, getSettings } = await loadSettingsModule()
    expect(getSettings()).toMatchObject(NEW_USER)

    await flushSettingsStoreForTests()
    expect(await savedMemoryRows()).toEqual(NEW_USER)
  })

  it('keeps a fresh profile a new user on the next launch, after its first Session', async () => {
    const { getSettings } = await loadSettingsModule()
    await seedSession('first')

    await restart()
    expect(getSettings()).toMatchObject(NEW_USER)
  })

  it('keeps notes off for an upgraded profile and asks once', async () => {
    await writeRawSetting('diffView', 'split')
    await seedSession('earlier')

    const { flushSettingsStoreForTests, getSettings } = await loadSettingsModule()
    expect(getSettings()).toMatchObject(EXISTING_USER)
    await flushSettingsStoreForTests()
    expect(await savedMemoryRows()).toEqual(EXISTING_USER)
  })

  it('shows the dialog until it is answered, and never after', async () => {
    await seedSession('earlier')
    const { getSettings, updateSettingsDurably } = await loadSettingsModule()

    await restart()
    expect(getSettings().memoryExistingUserSetup).toBe('pending')

    await updateSettingsDurably({ memoryExistingUserSetup: 'answered' })
    await restart()
    expect(getSettings()).toMatchObject({ ...EXISTING_USER, memoryExistingUserSetup: 'answered' })
  })

  it('applies the switches Turn on chose', async () => {
    await seedSession('earlier')
    const { getSettings, updateSettingsDurably } = await loadSettingsModule()

    await updateSettingsDurably({
      memoryInChats: true,
      memoryPersonalNotesInProjects: false,
      memoryExistingUserSetup: 'answered',
    })
    await restart()
    expect(getSettings()).toMatchObject({
      memoryInChats: true,
      memoryPersonalNotesInProjects: false,
      memoryExistingUserSetup: 'answered',
      // Unclaimed, so the first save row explains Memory as it does to a new user (#622).
      memoryFirstSaveExplanation: null,
    })
  })

  it('keeps the first decision when reloading before it is saved', async () => {
    await refuseSettingsWrites()
    const { flushSettingsStoreForTests, getSettings, refreshSettingsStore } =
      await loadSettingsModule()
    await flushSettingsStoreForTests()
    expect(await savedMemoryRows()).toEqual({})
    await seedSession('meanwhile')

    await refreshSettingsStore()
    expect(getSettings()).toMatchObject(NEW_USER)
  })

  it('fails closed on a saved value the setting does not know', async () => {
    await writeRawSetting('memoryExistingUserSetup', 'maybe')

    const { getSettings } = await loadSettingsModule()

    expect(() => getSettings()).toThrow(/Saved settings are invalid.*memoryExistingUserSetup/u)
  })
})
