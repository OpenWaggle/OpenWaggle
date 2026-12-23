import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseWagglePreset, type WagglePreset } from '@openwaggle/waggle-core'
import {
  isPiWaggleRemoved,
  piWaggleNewerWins,
  piWaggleRemovals,
  SEQUENTIAL_REMOVED_KEY,
} from './waggle-removals.js'
import {
  isRecord,
  readJsonValue,
  readPiWaggleSettingsFields,
  type PiWaggleSettingsFields,
  updatePiWaggleSettingsFields,
} from './waggle-settings-file.js'

export {
  isPiWaggleRemoved,
  piWaggleNewerWins,
  piWaggleRemovals,
  SEQUENTIAL_REMOVED_KEY,
  type PiWaggleRemovable,
} from './waggle-removals.js'
export {
  readPiWaggleSettingsFields,
  updatePiWaggleSettingsFields,
  type PiWaggleSettingsFields,
  type PiWaggleSettingsValue,
} from './waggle-settings-file.js'

const JSON_INDENT_SPACES = 2
const PI_CONFIG_DIR = '.pi'
const PI_AGENT_DIR = 'agent'
const OPENWAGGLE_CONFIG_DIR = '.openwaggle'
/** The shipped presets file: still read, never written (ADR 0103). */
const WAGGLE_PRESETS_FILE = 'waggle-presets.json'
const WAGGLE_SETTINGS_FILE = 'waggle.json'
const SEQUENTIAL_KEY = 'sequential'
const PRESETS_KEY = 'presets'
const HIDDEN_BUILT_INS_KEY = 'hiddenBuiltInPresetIds'

export interface PiWagglePresetsFileData {
  readonly wagglePresets: readonly WagglePreset[]
  readonly hiddenBuiltInPresetIds: readonly string[]
}

function uniqueStrings(values: readonly string[]) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

function parsePresetValues(rawPresets: readonly unknown[]) {
  const presets: WagglePreset[] = []
  for (const rawPreset of rawPresets) {
    const result = parseWagglePreset(rawPreset)
    if (result.success) {
      presets.push(result.value)
    }
  }
  return presets
}

/** The presets and hidden built-in ids a file holds, each list still unchecked. */
function presetData(presets: unknown, hidden: unknown) {
  const ids: string[] = []
  for (const id of Array.isArray(hidden) ? hidden : []) {
    if (typeof id === 'string' && id.trim().length > 0) ids.push(id)
  }
  const data: PiWagglePresetsFileData = {
    wagglePresets: Array.isArray(presets) ? parsePresetValues(presets) : [],
    hiddenBuiltInPresetIds: uniqueStrings(ids),
  }
  return data
}

/** The legacy `waggle-presets.json` of the user. It is read, and no longer written. */
export function getPiWaggleUserPresetsPath(
  agentDir: string = join(homedir(), PI_CONFIG_DIR, PI_AGENT_DIR),
) {
  return join(agentDir, WAGGLE_PRESETS_FILE)
}

/** The legacy `waggle-presets.json` of a project. It is read, and no longer written. */
export function getPiWaggleProjectPresetsPath(projectPath: string) {
  return join(projectPath, PI_CONFIG_DIR, WAGGLE_PRESETS_FILE)
}

/** Where a warning about a file goes: `console.warn`, or a logger the host passes in. */
export type PiWaggleWarn = (message: string, file: string) => void

function warnToConsole(message: string, file: string) {
  console.warn(`${message} (${file})`)
}

/** The legacy files already warned about in this process, so a file that stays wrong warns once. */
const warnedLegacyFiles = new Set<string>()

/**
 * The legacy `waggle-presets.json`'s presets; a file that is not there holds none. As before
 * ADR 0103, a file whose top level is not an object (a list, a string) holds none either, and
 * `warn` names it, once per file in this process, so reading and the migration's seeding go on
 * without it. A file that is not JSON still fails the read.
 */
export async function readPiWagglePresetsFileData(
  filePath: string,
  warn: PiWaggleWarn = warnToConsole,
) {
  const parsed = await readJsonValue(filePath)
  if (!isRecord(parsed)) {
    if (!warnedLegacyFiles.has(filePath)) {
      warnedLegacyFiles.add(filePath)
      warn('Ignored a legacy Waggle presets file that does not hold a JSON object', filePath)
    }
    return presetData(undefined, undefined)
  }
  return presetData(parsed.wagglePresets, parsed.hiddenBuiltInPresetIds)
}

export async function readPiWagglePresetsFile(filePath: string) {
  return (await readPiWagglePresetsFileData(filePath)).wagglePresets
}

export async function writePiWagglePresetsFileData(
  filePath: string,
  data: PiWagglePresetsFileData,
) {
  await mkdir(dirname(filePath), { recursive: true })
  await writeFile(
    filePath,
    `${JSON.stringify(
      {
        wagglePresets: data.wagglePresets,
        hiddenBuiltInPresetIds: uniqueStrings(data.hiddenBuiltInPresetIds),
      },
      null,
      JSON_INDENT_SPACES,
    )}\n`,
    'utf-8',
  )
}

export async function writePiWagglePresetsFile(filePath: string, presets: readonly WagglePreset[]) {
  await writePiWagglePresetsFileData(filePath, {
    wagglePresets: presets,
    hiddenBuiltInPresetIds: [],
  })
}

/** The user's `waggle.json`: Pi's own folder, which `pi-waggle` reads and writes. */
export function getPiWaggleUserSettingsPath(
  agentDir: string = join(homedir(), PI_CONFIG_DIR, PI_AGENT_DIR),
) {
  return join(agentDir, WAGGLE_SETTINGS_FILE)
}

/** A project's `.pi/waggle.json`, which `pi-waggle` reads and writes. */
export function getPiWaggleProjectSettingsPath(projectPath: string) {
  return join(projectPath, PI_CONFIG_DIR, WAGGLE_SETTINGS_FILE)
}

/** The user's `~/.openwaggle/waggle.json`: the OpenWaggle app's file, which `pi-waggle` reads and never writes. */
export function getOpenWaggleUserSettingsPath(home: string = homedir()) {
  return join(home, OPENWAGGLE_CONFIG_DIR, WAGGLE_SETTINGS_FILE)
}

/** A project's `.openwaggle/waggle.json`, the app's, which `pi-waggle` reads and never writes. */
export function getOpenWaggleProjectSettingsPath(projectPath: string) {
  return join(projectPath, OPENWAGGLE_CONFIG_DIR, WAGGLE_SETTINGS_FILE)
}

/** Whether the file's keys hold a `sequential` section: an object, however little it holds. */
function hasSequentialSection(fields: PiWaggleSettingsFields) {
  return isRecord(fields[SEQUENTIAL_KEY])
}

/** The `sequential` section a write changes: none yet, or an object. Anything else is refused. */
function writableSequentialSection(filePath: string, fields: PiWaggleSettingsFields) {
  const section = fields[SEQUENTIAL_KEY]
  if (section === undefined) {
    const empty: PiWaggleSettingsFields = {}
    return empty
  }
  if (!isRecord(section)) {
    throw new Error(`${filePath}: "${SEQUENTIAL_KEY}" is not an object, so it was left as it is.`)
  }
  return section
}

/** The presets and hidden built-in ids of the `sequential` section of a file's keys. */
export function piWaggleSequentialData(fields: PiWaggleSettingsFields) {
  const section = fields[SEQUENTIAL_KEY]
  return isRecord(section)
    ? presetData(section[PRESETS_KEY], section[HIDDEN_BUILT_INS_KEY])
    : presetData(undefined, undefined)
}

/**
 * One folder's presets (ADR 0103): the `sequential` section of its `waggle.json`, or, while that
 * file has none, the legacy `waggle-presets.json` beside it. `legacy` is that file's presets.
 * Once the section is there the legacy file is not read, which is how a delete or a restore
 * reaches what the legacy file held: `pi-waggle`'s first write copies it into the section.
 */
export function piWaggleScopeData(fields: PiWaggleSettingsFields, legacy: PiWagglePresetsFileData) {
  return hasSequentialSection(fields) ? piWaggleSequentialData(fields) : legacy
}

/**
 * One scope's pairs as two lists (ADR 0103), the app's and Pi's side, from the three files that
 * can hold them. `pi` is the `.pi/waggle.json`'s keys and `legacy` the `waggle-presets.json`
 * beside it, read by the rule above; `openwaggle` is the app's `waggle.json`'s keys. Each side
 * reads both folders and writes its own. For an id both lists hold, the entry with the greater
 * `updatedAt` stays in its list and the other is dropped, and a tie stays in the list of `own`,
 * the side that reads: so an edit on either side reaches the other whichever file held the pair
 * first, and the lists can be combined in either order. The app's `sequential.removed` records
 * hide an entry of `piFiles` while it keeps the recorded `updatedAt`, which is how a pair deleted
 * in the app disappears in `pi`, unless `pi` saved a newer one under that id since. `pi` never
 * writes the app's file, and the app never writes Pi's.
 */
export function piWaggleScopeLayers(input: {
  readonly pi: PiWaggleSettingsFields
  readonly legacy: PiWagglePresetsFileData
  readonly openwaggle: PiWaggleSettingsFields
  readonly own: 'pi' | 'openwaggle'
}) {
  const removed = piWaggleRemovals(input.openwaggle[SEQUENTIAL_KEY], SEQUENTIAL_REMOVED_KEY)
  const piSide = piWaggleScopeData(input.pi, input.legacy)
  const piShown = piSide.wagglePresets.filter((preset) => !isPiWaggleRemoved(removed, preset))
  const openwaggleSide = piWaggleSequentialData(input.openwaggle)
  const piOwn = input.own === 'pi'
  const wins = piWaggleNewerWins(
    piOwn ? piShown : openwaggleSide.wagglePresets,
    piOwn ? openwaggleSide.wagglePresets : piShown,
  )
  const layers: {
    readonly piFiles: PiWagglePresetsFileData
    readonly openwaggleFile: PiWagglePresetsFileData
  } = {
    piFiles: { ...piSide, wagglePresets: piOwn ? wins.own : wins.other },
    openwaggleFile: { ...openwaggleSide, wagglePresets: piOwn ? wins.other : wins.own },
  }
  return layers
}

/**
 * The presets of a `waggle.json`'s `sequential` section: the legacy `waggle-presets.json`'s
 * `wagglePresets` and `hiddenBuiltInPresetIds` under the names `presets` and
 * `hiddenBuiltInPresetIds`. Nothing else in the file is read.
 */
export async function readPiWaggleSettingsFileData(filePath: string) {
  return piWaggleSequentialData(await readPiWaggleSettingsFields(filePath))
}

/** The legacy `waggle-presets.json` that sits in the same folder as the `waggle.json` at `filePath`. */
function legacyPresetsBeside(filePath: string) {
  return join(dirname(filePath), WAGGLE_PRESETS_FILE)
}

function updateSequentialData(
  filePath: string,
  update: (data: PiWagglePresetsFileData) => PiWagglePresetsFileData,
  seedFromLegacy: boolean,
) {
  return updatePiWaggleSettingsFields(filePath, async (fields) => {
    const section = writableSequentialSection(filePath, fields)
    const current =
      seedFromLegacy && !hasSequentialSection(fields)
        ? await readPiWagglePresetsFileData(legacyPresetsBeside(filePath))
        : piWaggleSequentialData(fields)
    const data = update(current)
    const hidden = uniqueStrings(data.hiddenBuiltInPresetIds)
    // An undefined value is left out of the JSON, so no hidden ids writes no key.
    return {
      ...fields,
      [SEQUENTIAL_KEY]: {
        ...section,
        [PRESETS_KEY]: data.wagglePresets,
        [HIDDEN_BUILT_INS_KEY]: hidden.length > 0 ? hidden : undefined,
      },
    }
  })
}

/**
 * Changes the `presets` and `hiddenBuiltInPresetIds` of the file's `sequential` section in one
 * read-change-write. Every other key of the file, `parallel` first among them, and every other
 * key of the section goes back as it was. A `sequential` that is not an object is refused.
 */
export function updatePiWaggleSettingsFileData(
  filePath: string,
  update: (data: PiWagglePresetsFileData) => PiWagglePresetsFileData,
) {
  return updateSequentialData(filePath, update, false)
}

/**
 * `updatePiWaggleSettingsFileData` for the `waggle.json` `pi-waggle` owns. While the file has no
 * `sequential` section, `update` gets the presets and hidden built-in ids of the legacy
 * `waggle-presets.json` beside it, and the write puts the result in the new section: the first
 * write migrates the legacy file, which is never written or deleted (ADR 0103). A legacy file that
 * cannot be read fails the write, so it is not left behind unread.
 */
export function updatePiWaggleScopeFileData(
  filePath: string,
  update: (data: PiWagglePresetsFileData) => PiWagglePresetsFileData,
) {
  return updateSequentialData(filePath, update, true)
}

/** Replaces the `sequential` section's presets and hidden built-ins; see the update above. */
export function writePiWaggleSettingsFileData(filePath: string, data: PiWagglePresetsFileData) {
  return updatePiWaggleSettingsFileData(filePath, () => data)
}

/**
 * Several files' presets as one, lowest priority first: a later preset replaces an earlier one of
 * the same id, and every file's hidden built-ins hide.
 */
export function combinePiWagglePresetFiles(files: readonly PiWagglePresetsFileData[]) {
  const byId = new Map<string, WagglePreset>()
  for (const preset of files.flatMap((file) => file.wagglePresets)) byId.set(preset.id, preset)
  const data: PiWagglePresetsFileData = {
    wagglePresets: [...byId.values()],
    hiddenBuiltInPresetIds: uniqueStrings(files.flatMap((file) => file.hiddenBuiltInPresetIds)),
  }
  return data
}
