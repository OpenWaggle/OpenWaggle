import * as SqlClient from 'effect/sql/SqlClient'
import { parseJsonUnknown } from '@shared/schema'
import type { Settings } from '@shared/types/settings'
import { isRecord } from '@shared/utils/validation'
import * as Effect from 'effect/Effect'
import { SettingsStoreReadError } from '../errors'
import { createLogger } from '../logger'
import { publishSettingsStoreState, resetHostSnapshotForTests } from './authoritative-settings'
import { withInitialAppearance } from './settings/initial-appearance'
import { collectInitialDefaultWrites } from './settings/initial-default-writes'
import {
  forgetMemorySetupProfileForTests,
  withInitialDefaults,
} from './settings/initial-defaults-read'
import { CURRENT_SETTINGS_KEYS } from './settings/keys'
import { validatePersistedSettings } from './settings/persisted-validation'
import { collectSettingsPatchWrites } from './settings/persistence-plan'
import {
  buildNextSettingsSnapshot,
  buildSettingsSnapshot,
  createDefaultSettingsSnapshot,
} from './settings/snapshot'
import {
  chainWriteQueue,
  clearUncommittedInitialWrites,
  describeError,
  enqueueSettingsWrite,
  flushWriteQueue,
  queueStoredSettingWrite,
  writeInitialSettingsToDb,
  writeStoredSettingsToDb,
} from './settings/write-queue'
import { runStoreEffect } from './store-runtime'

const logger = createLogger('settings')
const currentSettingsKeys = new Set<string>(CURRENT_SETTINGS_KEYS)

interface SettingsStoreRow {
  readonly key: string
  readonly value_json: string
}

let settingsCache = createDefaultSettingsSnapshot()
let initializationPromise: Promise<void> | null = null
let settingsReadError: SettingsStoreReadError | null = null
let settingsReady = false

/** Every snapshot or readiness change is published as this process's authoritative Settings. */
function publishSettingsState(next: { cache?: Settings; ready?: boolean; fromHost?: true }) {
  if (next.cache) settingsCache = next.cache
  if (next.ready !== undefined) settingsReady = next.ready
  publishSettingsStoreState(settingsReady, settingsCache, next.fromHost === true)
}

async function listStoredSettings() {
  const rows = await runStoreEffect(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return yield* sql<SettingsStoreRow>`
        SELECT key, value_json
        FROM settings_store
      `
    }),
  )

  const stored: Record<string, unknown> = {}
  for (const row of rows) {
    if (!currentSettingsKeys.has(row.key)) continue
    try {
      stored[row.key] = parseJsonUnknown(row.value_json)
    } catch (error) {
      throw new SettingsStoreReadError({
        operation: 'decode',
        key: row.key,
        message: `Saved setting "${row.key}" is not valid JSON.`,
        cause: error,
      })
    }
  }
  return stored
}

function toSettingsReadError(error: unknown) {
  return error instanceof SettingsStoreReadError
    ? error
    : new SettingsStoreReadError({
        operation: 'read',
        message: 'OpenWaggle could not read the saved settings database.',
        cause: error,
      })
}

export function assertSettingsReady() {
  if (settingsReady) return
  throw (
    settingsReadError ??
    new SettingsStoreReadError({
      operation: 'read',
      message: 'OpenWaggle settings have not finished loading.',
    })
  )
}

export async function initializeSettingsStore() {
  if (initializationPromise) return initializationPromise
  if (settingsReady) return

  const attempt = (async () => {
    try {
      const storedSettings = await listStoredSettings()
      validatePersistedSettings(storedSettings)
      const built = buildSettingsSnapshot(await withInitialDefaults(storedSettings))
      settingsCache = built.settings
      settingsReadError = null
      publishSettingsState({ ready: true })

      // One transaction. If it fails, every later write retries it, filling only unsaved keys:
      // saved settings without an access mode would make a new install look old on its next start.
      const initialWrites = collectInitialDefaultWrites(storedSettings, built.settings)
      if (initialWrites.length > 0) {
        void enqueueSettingsWrite(
          () => writeInitialSettingsToDb(initialWrites),
          'initial defaults',
        ).catch(() => undefined)
      }
    } catch (error) {
      settingsReadError = toSettingsReadError(error)
      publishSettingsState({ ready: false })
      const { operation, key, message } = settingsReadError
      logger.error('Failed to initialize settings cache from SQLite', {
        operation,
        key,
        error: message,
        cause: describeError(settingsReadError.cause),
      })
    }
  })()
  initializationPromise = attempt

  await attempt
  if (!settingsReady && initializationPromise === attempt) initializationPromise = null
}

/** Reload the durable snapshot so long-lived GUI and detached Host processes see each other's writes. */
export function refreshSettingsStore() {
  return chainWriteQueue(async () => {
    try {
      const storedSettings = await listStoredSettings()
      validatePersistedSettings(storedSettings)
      settingsCache = buildSettingsSnapshot(await withInitialDefaults(storedSettings)).settings
      settingsReadError = null
      publishSettingsState({ ready: true })
    } catch (error) {
      settingsReadError = toSettingsReadError(error)
      publishSettingsState({ ready: false })
      initializationPromise = null
      throw settingsReadError
    }
  }) satisfies Promise<void>
}

/** Install the authoritative Host snapshot without writing to the attached GUI's isolated DB. */
export function hydrateSettingsStoreFromHost(snapshot: unknown) {
  if (!isRecord(snapshot)) throw new Error('Session Host returned an invalid settings snapshot.')
  for (const key of CURRENT_SETTINGS_KEYS) {
    if (!Object.hasOwn(snapshot, key) || snapshot[key] === undefined) {
      throw new SettingsStoreReadError({
        operation: 'decode',
        key,
        message: `Session Host returned an incomplete settings snapshot: ${key}.`,
      })
    }
  }
  validatePersistedSettings(snapshot)
  // A Host from before the choice, still running after an update, belongs to an existing install.
  settingsCache = buildSettingsSnapshot(withInitialAppearance(snapshot, false)).settings
  settingsReadError = null
  publishSettingsState({ ready: true, fromHost: true })
  initializationPromise ??= Promise.resolve()
}

export async function flushSettingsStoreForTests() {
  await flushWriteQueue()
}

/**
 * Clear the module-level cache and its idempotence guard so a test can re-read a
 * fresh database through `initializeSettingsStore()`.
 *
 * Exists so tests do not need `vi.resetModules()` to get a clean cache. Resetting
 * the module registry also replaced the app runtime module, which orphaned a live
 * better-sqlite3 Database per test inside a worker vitest reuses across files, and
 * that accumulation crashed the addon at teardown (#151).
 */
export async function resetSettingsStoreForTests() {
  await flushWriteQueue()
  clearUncommittedInitialWrites()
  initializationPromise = null
  settingsReadError = null
  forgetMemorySetupProfileForTests()
  settingsCache = createDefaultSettingsSnapshot()
  resetHostSnapshotForTests()
  publishSettingsState({ ready: false })
}

export function getSettings() {
  assertSettingsReady()
  return settingsCache
}

export function updateSettings(partial: Partial<Settings>) {
  assertSettingsReady()
  const nextSettings = buildNextSettingsSnapshot(settingsCache, partial)
  publishSettingsState({ cache: nextSettings })

  for (const write of collectSettingsPatchWrites(partial, nextSettings)) {
    void queueStoredSettingWrite(write.key, write.value).catch(() => undefined)
  }
}

function updateProjectToggleMapDurably(
  label: string,
  mapKey: 'skillTogglesByProject' | 'agentDefinitionTogglesByProject',
  projectPath: string,
  entryId: string,
  enabled: boolean,
) {
  assertSettingsReady()
  return enqueueSettingsWrite(() => {
    const currentMap = settingsCache[mapKey]
    const nextMap = {
      ...currentMap,
      [projectPath]: { ...currentMap[projectPath], [entryId]: enabled },
    }
    return mapKey === 'skillTogglesByProject'
      ? persistSettingsPatch({ skillTogglesByProject: nextMap })
      : persistSettingsPatch({ agentDefinitionTogglesByProject: nextMap })
  }, label)
}

export function updateSkillToggleDurably(projectPath: string, skillId: string, enabled: boolean) {
  return updateProjectToggleMapDurably(
    'skill toggle',
    'skillTogglesByProject',
    projectPath,
    skillId,
    enabled,
  )
}

export function updateAgentDefinitionToggleDurably(
  projectPath: string,
  agentName: string,
  enabled: boolean,
) {
  return updateProjectToggleMapDurably(
    'Agent definition toggle',
    'agentDefinitionTogglesByProject',
    projectPath,
    agentName,
    enabled,
  )
}

/**
 * Sets one project's personal default model (ADR 0074) inside the write queue. It lives only in
 * the app DB, never in the repo-local settings file.
 */
export function updateSelectedModelDurably(projectPath: string, model: string) {
  assertSettingsReady()
  return enqueueSettingsWrite(
    () =>
      persistSettingsPatch({
        selectedModelsByProject: { ...settingsCache.selectedModelsByProject, [projectPath]: model },
      }),
    'project model',
  )
}

/** Deletes one project's personal default model entry in the write queue. */
export function deleteSelectedModelDurably(projectPath: string) {
  assertSettingsReady()
  return enqueueSettingsWrite(() => {
    const { [projectPath]: _removed, ...rest } = settingsCache.selectedModelsByProject
    return persistSettingsPatch({ selectedModelsByProject: rest })
  }, 'project model removal')
}

/**
 * Persists one settings patch in queue order before publishing it to readers. Reserved for
 * workflows whose rollback depends on knowing the new identity is durable.
 */
export function updateSettingsDurably(partial: Partial<Settings>) {
  assertSettingsReady()
  return enqueueSettingsWrite(() => persistSettingsPatch(partial), 'durable settings patch')
}

export async function persistSettingsPatch(partial: Partial<Settings>) {
  assertSettingsReady()
  const nextSettings = buildNextSettingsSnapshot(settingsCache, partial)
  const writes = collectSettingsPatchWrites(partial, nextSettings)
  await writeStoredSettingsToDb(writes)
  // A normal settings update may have changed another field while SQLite was
  // writing. Re-apply only this patch to the latest cache instead of
  // publishing the older full snapshot.
  publishSettingsState({ cache: buildNextSettingsSnapshot(settingsCache, partial) })
}
