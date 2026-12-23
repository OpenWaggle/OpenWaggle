import {
  combinePiWagglePresetFiles,
  type PiWagglePresetsFileData,
  readPiWagglePresetsFileData,
  readPiWaggleSettingsFileData,
  updatePiWaggleSettingsFileData,
} from '@openwaggle/pi-waggle/preset-storage'
import { mergePiWagglePresetLayers } from '@openwaggle/pi-waggle/presets'
import { safeDecodeUnknown } from '@shared/schema'
import { wagglePresetSchema } from '@shared/schemas/waggle'
import { WagglePresetId } from '@shared/types/brand'
import { createWaggleModelBinding, type WagglePreset } from '@shared/types/waggle'
import { Effect, Layer } from 'effect'
import { createLogger } from '../logger'
import { describeError } from '../utils/describe-error'
import { WagglePresetsRepository } from '../ports/waggle-presets-repository'
import { BUILT_IN_WAGGLE_PRESETS } from './settings-waggle-presets-built-ins'
import {
  projectWaggleFiles,
  userWaggleFiles,
  type WaggleSettingsScopeFiles,
} from './waggle-settings-paths'

const logger = createLogger('waggle-presets-repository')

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

const NO_PRESETS: PiWagglePresetsFileData = { wagglePresets: [], hiddenBuiltInPresetIds: [] }

function readOrNone(filePath: string, read: typeof readPiWaggleSettingsFileData) {
  return read(filePath).catch((error: unknown) => {
    logger.warn('Failed to read Waggle presets', { filePath, error: describeError(error) })
    return NO_PRESETS
  })
}

/** One scope's presets: the legacy file, then Pi's `waggle.json`, then OpenWaggle's (ADR 0103). */
async function readScopePresetState(files: WaggleSettingsScopeFiles) {
  const combined = combinePiWagglePresetFiles(
    await Promise.all([
      readOrNone(files.legacy, readPiWagglePresetsFileData),
      readOrNone(files.pi, readPiWaggleSettingsFileData),
      readOrNone(files.openwaggle, readPiWaggleSettingsFileData),
    ]),
  )
  return {
    presets: hydratePresets(combined.wagglePresets),
    hiddenBuiltInPresetIds: combined.hiddenBuiltInPresetIds,
  }
}

/** The one file the app writes for a scope: OpenWaggle's own `waggle.json`. */
function writeTarget(projectPath?: string | null) {
  return (projectPath ? projectWaggleFiles(projectPath) : userWaggleFiles()).openwaggle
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
    readScopePresetState(userWaggleFiles()),
    projectPath
      ? readScopePresetState(projectWaggleFiles(projectPath))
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
 * Saves into the `.openwaggle/waggle.json` of the scope, replacing a preset of the same id there. A
 * preset of that id in a Pi or legacy file stays where it is, and the saved one beats it.
 */
async function saveWagglePreset(preset: WagglePreset, projectPath?: string | null) {
  const saved = normalizeSavedPreset(preset)
  await updatePiWaggleSettingsFileData(writeTarget(projectPath), (current) => ({
    ...current,
    wagglePresets: [...current.wagglePresets.filter((existing) => existing.id !== saved.id), saved],
  }))
  return saved
}

/**
 * Deletes from the `.openwaggle/waggle.json` of the scope only. A preset that a Pi or legacy file
 * holds is not the app's to remove, and shows again.
 */
async function deleteWagglePreset(id: WagglePresetId, projectPath?: string | null) {
  await updatePiWaggleSettingsFileData(writeTarget(projectPath), (current) => ({
    ...current,
    wagglePresets: current.wagglePresets.filter((preset) => preset.id !== id),
  }))
}

export const SettingsWagglePresetsRepositoryLive = Layer.succeed(
  WagglePresetsRepository,
  WagglePresetsRepository.of({
    list: (projectPath) => Effect.promise(() => listWagglePresets(projectPath)),
    save: (preset, projectPath) => Effect.promise(() => saveWagglePreset(preset, projectPath)),
    delete: (id, projectPath) => Effect.promise(() => deleteWagglePreset(id, projectPath)),
  }),
)
