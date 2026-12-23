import {
  combinePiWagglePresetFiles,
  type PiWagglePresetsFileData,
  readPiWagglePresetsFileData,
  type PiWaggleSettingsFields,
  piWaggleSequentialData,
  readPiWaggleSettingsFields,
  readPiWaggleSettingsFileData,
  updatePiWaggleSettingsFields,
  updatePiWaggleSettingsFileData,
} from '@openwaggle/pi-waggle/preset-storage'
import { mergePiWagglePresetLayers } from '@openwaggle/pi-waggle/presets'
import { safeDecodeUnknown } from '@shared/schema'
import { wagglePresetSchema } from '@shared/schemas/waggle'
import { WagglePresetId } from '@shared/types/brand'
import { createWaggleModelBinding, type WagglePreset } from '@shared/types/waggle'
import { Effect, Layer } from 'effect'
import { WagglePresetsRepository } from '../ports/waggle-presets-repository'
import { BUILT_IN_WAGGLE_PRESETS } from './settings-waggle-presets-built-ins'
import {
  waggleFilesOf,
  projectWaggleFiles,
  readOrFallback,
  removedIds,
  userWaggleFiles,
  withRemoved,
  type WaggleSettingsScopeFiles,
} from './waggle-settings-paths'

function hydratePreset(raw: unknown) {
  const result = safeDecodeUnknown(wagglePresetSchema, raw)
  if (!result.success) {
    return null
  }

  const preset = result.data
  const [first, second] = preset.config.agents
  const value: WagglePreset = {
    ...preset,
    id: WagglePresetId(preset.id),
    config: {
      ...preset.config,
      agents: [
        { ...first, model: createWaggleModelBinding(first.model) },
        { ...second, model: createWaggleModelBinding(second.model) },
      ],
    },
  }
  return value
}

/** The presets of `raw` that decode, hydrated; the rest are skipped. */
function hydratePresets(raw: readonly unknown[]) {
  return raw.flatMap((entry) => {
    const preset = hydratePreset(entry)
    return preset ? [preset] : []
  })
}

const REMOVED_KEY = 'removed'

const NO_PRESETS: PiWagglePresetsFileData = { wagglePresets: [], hiddenBuiltInPresetIds: [] }
const NO_FIELDS: PiWaggleSettingsFields = {}

/** One scope's presets: the legacy file, then Pi's `waggle.json`, then OpenWaggle's (ADR 0103). */
async function readScope(files: WaggleSettingsScopeFiles) {
  const [legacy, pi, fields] = await Promise.all([
    readOrFallback(files.legacy, readPiWagglePresetsFileData, NO_PRESETS),
    readOrFallback(files.pi, readPiWaggleSettingsFileData, NO_PRESETS),
    readOrFallback(files.openwaggle, readPiWaggleSettingsFields, NO_FIELDS),
  ])
  const removed = removedIds(fields.sequential, REMOVED_KEY)
  const combined = combinePiWagglePresetFiles([
    ...[legacy, pi].map((file) => ({
      ...file,
      wagglePresets: file.wagglePresets.filter((preset) => !removed.has(preset.id)),
    })),
    piWaggleSequentialData(fields),
  ])
  return {
    presets: hydratePresets(combined.wagglePresets),
    hiddenBuiltInPresetIds: combined.hiddenBuiltInPresetIds,
  }
}

function validatePresetForSave(preset: WagglePreset) {
  const hydrated = hydratePreset(preset)
  if (!hydrated) {
    throw new Error('Invalid Waggle preset. Select a model for each agent or use $inherit.')
  }
  return hydrated
}

function normalizeSavedPreset(preset: WagglePreset) {
  const now = Date.now()
  const validatedPreset = validatePresetForSave(preset)
  return {
    ...validatedPreset,
    id: String(validatedPreset.id).trim()
      ? validatedPreset.id
      : WagglePresetId(globalThis.crypto.randomUUID()),
    isBuiltIn: false,
    createdAt: validatedPreset.createdAt > 0 ? validatedPreset.createdAt : now,
    updatedAt: now,
  } satisfies WagglePreset
}

async function listWagglePresets(projectPath?: string | null) {
  const [userState, projectState] = await Promise.all([
    readScope(userWaggleFiles()),
    projectPath
      ? readScope(projectWaggleFiles(projectPath))
      : { presets: [], hiddenBuiltInPresetIds: [] },
  ])

  return mergePiWagglePresetLayers({
    builtIns: BUILT_IN_WAGGLE_PRESETS,
    userPresets: userState.presets,
    projectPresets: projectState.presets,
    userHiddenBuiltInPresetIds: userState.hiddenBuiltInPresetIds,
    projectHiddenBuiltInPresetIds: projectState.hiddenBuiltInPresetIds,
  }).flatMap((entry) => hydratePresets([entry.preset]))
}

/**
 * Saves into the `.openwaggle/waggle.json` of the scope, replacing a preset of the same id there.
 * A preset of that id in a Pi or legacy file stays where it is, and the saved one beats it. That
 * shows an id the scope had removed, because a file never hides its own presets.
 */
async function saveWagglePreset(preset: WagglePreset, projectPath?: string | null) {
  const saved = normalizeSavedPreset(preset)
  await updatePiWaggleSettingsFileData(waggleFilesOf(projectPath).openwaggle, (current) => ({
    ...current,
    wagglePresets: [...current.wagglePresets.filter((existing) => existing.id !== saved.id), saved],
  }))
  return saved
}

/**
 * Deletes from the `.openwaggle/waggle.json` of the scope. A preset a Pi or legacy file of that
 * scope holds is not the app's to remove, so the file records its id as removed and the scope
 * stops listing it. `pi` ignores the record.
 */
async function deleteWagglePreset(id: WagglePresetId, projectPath?: string | null) {
  const scope = waggleFilesOf(projectPath)
  await updatePiWaggleSettingsFileData(scope.openwaggle, (current) => ({
    ...current,
    wagglePresets: current.wagglePresets.filter((preset) => preset.id !== id),
  }))
  const lower = await Promise.all([
    readOrFallback(scope.legacy, readPiWagglePresetsFileData, NO_PRESETS),
    readOrFallback(scope.pi, readPiWaggleSettingsFileData, NO_PRESETS),
  ])
  const inLower = lower.some((file) => file.wagglePresets.some((preset) => preset.id === id))
  if (inLower) {
    await updatePiWaggleSettingsFields(scope.openwaggle, (fields) => ({
      ...fields,
      sequential: withRemoved(fields.sequential, REMOVED_KEY, id),
    }))
  }
}

export const SettingsWagglePresetsRepositoryLive = Layer.succeed(
  WagglePresetsRepository,
  WagglePresetsRepository.of({
    list: (projectPath) => Effect.promise(() => listWagglePresets(projectPath)),
    save: (preset, projectPath) => Effect.promise(() => saveWagglePreset(preset, projectPath)),
    delete: (id, projectPath) => Effect.promise(() => deleteWagglePreset(id, projectPath)),
  }),
)
