import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { runStoreEffect } from '../store-runtime'
import { isNewInstall, withInitialAppearance } from './initial-appearance'
import {
  type MemorySetupProfile,
  needsInitialMemorySetup,
  withInitialAuthorizationMode,
  withInitialMemorySetup,
} from './initial-default-writes'

/**
 * Whether the profile held Sessions when this process first needed Memory's first-time choice;
 * kept so a reload before that choice is saved cannot turn a new user into an existing one.
 */
let memorySetupProfile: MemorySetupProfile | null = null

/** Whether the database holds any Session, archived ones included. */
function profileHasSessions() {
  return runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const tables = yield* sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sessions'
      `
      if (tables.length === 0) return false
      const rows = yield* sql<{ readonly id: string }>`SELECT id FROM sessions LIMIT 1`
      return rows.length > 0
    }),
  )
}

/**
 * The saved settings with the first-time defaults of a profile that has not saved them yet: the
 * access mode, the Appearance and Memory's first-time choice. Only a profile whose Memory choice is
 * unsaved reads the Sessions table, once per process.
 */
export async function withInitialDefaults(
  storedSettings: Parameters<typeof withInitialAuthorizationMode>[0],
) {
  const withChoices = withInitialAppearance(
    withInitialAuthorizationMode(storedSettings),
    isNewInstall(storedSettings),
  )
  if (!needsInitialMemorySetup(storedSettings)) return withChoices
  memorySetupProfile ??= (await profileHasSessions()) ? 'existing' : 'new'
  return withInitialMemorySetup(withChoices, memorySetupProfile)
}

/** Part of `resetSettingsStoreForTests`: the next read decides again from the database. */
export function forgetMemorySetupProfileForTests() {
  memorySetupProfile = null
}
