import {
  combinePiWagglePresetFiles,
  type PiWagglePresetsFileData,
  type PiWaggleSettingsFields,
  piWaggleScopeData,
  piWaggleScopeLayers,
  SEQUENTIAL_REMOVED_KEY,
  readPiWaggleSettingsFields,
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
  readLegacyPresets,
  readOrFallback,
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

const NO_PRESETS: PiWagglePresetsFileData = { wagglePresets: [], hiddenBuiltInPresetIds: [] }
const NO_FIELDS: PiWaggleSettingsFields = {}

/** The scope's Pi-side files, which the app never writes: `.pi/waggle.json` and the legacy `waggle-presets.json`. */
async function readPiFiles(files: WaggleSettingsScopeFiles) {
  const [legacy, pi] = await Promise.all([
    readOrFallback(files.legacy, readLegacyPresets, NO_PRESETS),
    readOrFallback(files.pi, readPiWaggleSettingsFields, NO_FIELDS),
  ])
  return { legacy, pi }
}

/**
 * The presets of the scope's lower files, which the app never writes: `.pi/waggle.json`'s
 * `sequential` section or, while that file has none, the legacy `waggle-presets.json` beside it
 * (the rule `pi-waggle` applies, ADR 0103).
 */
async function readLowerFiles(files: WaggleSettingsScopeFiles) {
  const { legacy, pi } = await readPiFiles(files)
  return piWaggleScopeData(pi, legacy)
}

/**
 * One scope's presets: the lower files and OpenWaggle's `waggle.json`. For an id both hold, the
 * greater `updatedAt` wins and a tie goes to OpenWaggle's file (ADR 0103). `pi` reads the same
 * files by the same rule, with a tie going to its own `.pi` files.
 */
async function readScope(files: WaggleSettingsScopeFiles) {
  const [piFiles, fields] = await Promise.all([
    readPiFiles(files),
    readOrFallback(files.openwaggle, readPiWaggleSettingsFields, NO_FIELDS),
  ])
  const layers = piWaggleScopeLayers({ ...piFiles, openwaggle: fields, own: 'openwaggle' })
  const combined = combinePiWagglePresetFiles([layers.piFiles, layers.openwaggleFile])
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
 * A preset of that id in a Pi or legacy file stays where it is, and the saved one beats it,
 * because the save is newer. That shows an id the scope had removed, because a file never hides
 * its own presets.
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
 * The scope a delete acts in: the selected project's when its files list the id, else the user's.
 * With a project selected the page lists the user's pairs too, and a delete of one of those must
 * reach the user's files, not only look in the project's.
 */
async function deleteScope(id: WagglePresetId, projectPath?: string | null) {
  if (!projectPath) return userWaggleFiles()
  const project = projectWaggleFiles(projectPath)
  const holds = (await readScope(project)).presets.some((preset) => preset.id === id)
  return holds ? project : userWaggleFiles()
}

/**
 * Deletes from the `.openwaggle/waggle.json` of the scope where the pair lives (`deleteScope`). A
 * preset a Pi or legacy file of that scope holds is not the app's to remove, so the file records
 * its id and `updatedAt` as removed and the scope stops listing that preset. A preset of the same
 * id that is saved later in `pi` has another `updatedAt` and shows. `pi` ignores the record.
 */
async function deleteWagglePreset(id: WagglePresetId, projectPath?: string | null) {
  const scope = await deleteScope(id, projectPath)
  await updatePiWaggleSettingsFileData(scope.openwaggle, (current) => ({
    ...current,
    wagglePresets: current.wagglePresets.filter((preset) => preset.id !== id),
  }))
  const lower = (await readLowerFiles(scope)).wagglePresets.find((preset) => preset.id === id)
  if (lower) {
    await updatePiWaggleSettingsFields(scope.openwaggle, (fields) => ({
      ...fields,
      sequential: withRemoved(
        fields.sequential,
        SEQUENTIAL_REMOVED_KEY,
        lower,
        `${scope.openwaggle}: "sequential"`,
      ),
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
