import { chmod, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { parseWagglePreset, type WagglePreset } from '@openwaggle/waggle-core'

const JSON_INDENT_SPACES = 2
/** The permission bits of a file's mode: what a rewrite keeps. */
const PERMISSION_BITS = 0o7777
const PI_CONFIG_DIR = '.pi'
const PI_AGENT_DIR = 'agent'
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

/** The legacy `waggle-presets.json`'s presets; a file that is not there holds none. */
export async function readPiWagglePresetsFileData(filePath: string) {
  const fields = await readPiWaggleSettingsFields(filePath)
  return presetData(fields.wagglePresets, fields.hiddenBuiltInPresetIds)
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

/** One value of a `waggle.json`, as stored: JSON that this package has not checked. */
export type PiWaggleSettingsValue = string | number | boolean | null | object | undefined

/** A `waggle.json` as stored: its top-level keys. */
export type PiWaggleSettingsFields = Readonly<Record<string, PiWaggleSettingsValue>>

function isRecord(value: unknown): value is PiWaggleSettingsFields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The file's top-level keys, empty when it is not there. A file that is not JSON, or whose top
 * level is not an object, fails the read, so a write never overwrites it.
 */
export async function readPiWaggleSettingsFields(filePath: string) {
  let raw: string
  try {
    raw = await readFile(filePath, 'utf-8')
  } catch (error) {
    if (isMissing(error)) {
      const empty: PiWaggleSettingsFields = {}
      return empty
    }
    throw error
  }
  const parsed: unknown = raw.trim().length > 0 ? JSON.parse(raw) : {}
  if (!isRecord(parsed)) {
    throw new Error(`${filePath} does not hold a JSON object, so it was left as it is.`)
  }
  const fields: PiWaggleSettingsFields = parsed
  return fields
}

/** One read-change-write at a time per file in this process, so two saves in a row both land. */
const settingsQueues = new Map<string, Promise<unknown>>()

function isMissing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

/**
 * Where a write of `filePath` lands, and the permission bits it keeps. A symbolic link is followed
 * to its real file, so the rename replaces that file and leaves the link; a file that is not there
 * yet keeps the default mode.
 */
async function writeTarget(filePath: string) {
  try {
    const target = await realpath(filePath)
    return { target, mode: (await stat(target)).mode & PERMISSION_BITS }
  } catch (error) {
    if (isMissing(error)) return { target: filePath, mode: undefined }
    throw error
  }
}

/**
 * Reads the file, applies `update` to its top-level keys and writes the result through a
 * temporary file and a rename, so a reader never sees half a file. A key the update leaves alone
 * goes back as it was read, and the file keeps its mode and, if it is a symbolic link, its link.
 * `waggle.json` has one writer per scope but two sections, so every writer goes through here and
 * keeps the section it does not own.
 */
export function updatePiWaggleSettingsFields(
  filePath: string,
  update: (
    fields: PiWaggleSettingsFields,
  ) => PiWaggleSettingsFields | Promise<PiWaggleSettingsFields>,
) {
  const work = async () => {
    const [next, { target, mode }] = await Promise.all([
      readPiWaggleSettingsFields(filePath).then(update),
      writeTarget(filePath),
    ])
    const temporary = `${target}.${randomUUID()}.tmp`
    await mkdir(dirname(target), { recursive: true })
    try {
      await writeFile(temporary, `${JSON.stringify(next, null, JSON_INDENT_SPACES)}\n`, 'utf-8')
      if (mode !== undefined) await chmod(temporary, mode)
      await rename(temporary, target)
    } catch (error) {
      await rm(temporary, { force: true })
      throw error
    }
  }
  const run = (settingsQueues.get(filePath) ?? Promise.resolve()).then(work, work)
  settingsQueues.set(filePath, run)
  return run.finally(() => {
    if (settingsQueues.get(filePath) === run) settingsQueues.delete(filePath)
  })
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
 * Several files' presets as one, lowest priority first. `mergePiWagglePresetLayers` lets a later
 * preset replace an earlier one of the same id, and every file's hidden built-ins hide.
 */
export function combinePiWagglePresetFiles(files: readonly PiWagglePresetsFileData[]) {
  const data: PiWagglePresetsFileData = {
    wagglePresets: files.flatMap((file) => file.wagglePresets),
    hiddenBuiltInPresetIds: uniqueStrings(files.flatMap((file) => file.hiddenBuiltInPresetIds)),
  }
  return data
}
