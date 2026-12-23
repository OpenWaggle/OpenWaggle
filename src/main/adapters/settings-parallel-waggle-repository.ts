import {
  type PiWaggleSettingsFields,
  readPiWaggleFields,
  updatePiWaggleFields,
} from '@openwaggle/pi-waggle/preset-storage'
import {
  DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
  MAX_LINEUPS_PER_FILE,
} from '@shared/constants/parallel-waggle'
import { safeDecodeUnknown } from '@shared/schema'
import { lineupSchema, parallelWaggleDefaultsSchema } from '@shared/schemas/parallel-waggle'
import { jsonObjectSchema } from '@shared/schemas/validation'
import { LineupId } from '@shared/types/brand'
import type { JsonObject, JsonValue } from '@shared/types/json'
import type { Lineup, LineupInput, ParallelWaggleDefaults } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { createLogger } from '../logger'
import { ParallelWaggleSettingsRepository } from '../ports/parallel-waggle-settings-repository'
import {
  filesOf,
  projectFiles,
  readOr,
  removedIds,
  userFiles,
  withRemoved,
} from './waggle-settings-paths'

const logger = createLogger('parallel-waggle-settings-repository')

const PARALLEL_KEY = 'parallel'
const LINEUPS_KEY = 'lineups'
const DEFAULTS_KEY = 'defaults'
const DEFAULT_LINEUP_KEY = 'defaultLineup'
const REMOVED_KEY = 'removedLineups'
/** A scope's layers come as Pi's file then OpenWaggle's. */
const FILES_PER_SCOPE = 2

/**
 * One entry of a file's `parallel.lineups`: the Lineup it decodes to, or, when it does not decode,
 * the raw JSON as stored so a write puts it back unchanged.
 */
type StoredEntry =
  | { readonly lineup: Lineup; readonly raw: null }
  | { readonly lineup: null; readonly raw: JsonValue }

/**
 * What one file's `parallel` section holds, kept whole so a write puts back everything it did not
 * change. `fields` is the section as parsed: unknown keys (a newer OpenWaggle's), and `defaults`
 * as stored, even when they cannot be decoded, stay in it. `entries` are the raw items of
 * `lineups` in file order, including the ones that do not decode and those past the cap. The
 * file's other sections (`sequential` first) are never read here, and a write keeps them.
 */
interface StoredSettings {
  readonly fields: JsonObject
  readonly entries: readonly StoredEntry[]
}

const EMPTY_SETTINGS: StoredSettings = { fields: {}, entries: [] }

function readEntries(file: string, fields: JsonObject) {
  const raw = fields[LINEUPS_KEY]
  if (!Array.isArray(raw)) return []
  const entries: StoredEntry[] = []
  for (const entry of raw) {
    const decoded = safeDecodeUnknown(lineupSchema, entry)
    if (!decoded.success) {
      logger.warn('Skipped an unreadable Lineup', { file, issues: decoded.issues })
    }
    entries.push(
      decoded.success ? { lineup: decoded.data, raw: null } : { lineup: null, raw: entry },
    )
  }
  return entries
}

function decodeLineups(entries: readonly StoredEntry[]) {
  return entries.flatMap((entry) => (entry.lineup ? [entry.lineup] : []))
}

function readDefaults(file: string, fields: JsonObject) {
  const entry = fields[DEFAULTS_KEY]
  if (entry === undefined) return null
  const decoded = safeDecodeUnknown(parallelWaggleDefaultsSchema, entry)
  if (decoded.success) return decoded.data
  logger.warn('Ignored unreadable defaults', {
    file,
    issues: decoded.issues,
  })
  return null
}

function readDefaultLineupId(fields: JsonObject) {
  const id = fields[DEFAULT_LINEUP_KEY]
  return typeof id === 'string' && id ? LineupId(id) : null
}

/** The `parallel` section of one file, from its top-level keys; none when it has no section. */
function parallelSettings(file: string, topLevel: PiWaggleSettingsFields) {
  const section = topLevel[PARALLEL_KEY]
  if (section === undefined) return EMPTY_SETTINGS
  const decoded = safeDecodeUnknown(jsonObjectSchema, section)
  if (!decoded.success) {
    throw new Error(`${file}: "${PARALLEL_KEY}" is not an object (left as it is).`)
  }
  const fields: JsonObject = decoded.data
  return { fields, entries: readEntries(file, fields) }
}

/**
 * The file's `parallel` settings; none when it is not there. A file that is not JSON, or whose top
 * level or `parallel` is not an object, fails the read: it is neither read nor overwritten.
 */
async function readSettings(file: string) {
  return parallelSettings(file, await readPiWaggleFields(file))
}

function readSafe(file: string) {
  return readOr(file, readSettings, EMPTY_SETTINGS)
}

/**
 * Changes one file's `parallel` section in one read-change-write that no other write of the file
 * in this process interleaves with, through a temporary file and a rename. `change` gets what the
 * section holds and answers its new content; every other key of the file goes back as it was.
 */
function patch(file: string, change: (current: StoredSettings) => PiWaggleSettingsFields) {
  return updatePiWaggleFields(file, (topLevel) => ({
    ...topLevel,
    [PARALLEL_KEY]: change(parallelSettings(file, topLevel)),
  }))
}

/**
 * The section's fields with its `lineups` replaced by `entries` and, with `hide`, that id added to
 * `removedLineups`.
 */
function withEntries(
  settings: StoredSettings,
  file: string,
  entries: readonly StoredEntry[],
  hide?: string,
) {
  if (LINEUPS_KEY in settings.fields && !Array.isArray(settings.fields[LINEUPS_KEY])) {
    throw new Error(`${file}: "${LINEUPS_KEY}" is not a list (left as it is).`)
  }
  return {
    ...(hide === undefined ? settings.fields : withRemoved(settings.fields, REMOVED_KEY, hide)),
    [LINEUPS_KEY]: entries.map((entry) => entry.lineup ?? entry.raw),
  }
}

/**
 * Each file of the user's scope and, with a project, the project's, lowest priority first (ADR
 * 0103): Pi's then OpenWaggle's, the user's then the project's.
 */
async function readLayers(projectPath?: string | null) {
  const user = userFiles()
  const project = projectPath ? projectFiles(projectPath) : null
  const files = [user.pi, user.openwaggle, ...(project ? [project.pi, project.openwaggle] : [])]
  const layers = await Promise.all(files.map(readSafe))
  return { layers }
}

/**
 * The Lineups the layers list, lowest priority first: Pi's file then OpenWaggle's of each scope. A
 * higher layer replaces one of the same id, and an OpenWaggle file's `removedLineups` hides its
 * Pi file's (ADR 0103).
 */
function visible(layers: readonly StoredSettings[]) {
  const lineups = layers.map((layer, index) => {
    const removed =
      index % FILES_PER_SCOPE === 0
        ? removedIds(layers[index + 1]?.fields, REMOVED_KEY)
        : new Set<string>()
    return decodeLineups(layer.entries).filter((lineup) => !removed.has(lineup.id))
  })
  return lineups.flatMap((layer, index) => {
    const overriding = new Set(
      lineups.slice(index + 1).flatMap((higher) => higher.map((l) => l.id)),
    )
    return layer.filter((lineup) => !overriding.has(lineup.id))
  })
}

async function listLineups(projectPath?: string | null) {
  return visible((await readLayers(projectPath)).layers)
}

/** Saves into the `.openwaggle/waggle.json` of the scope, the one Lineups file the app writes. */
async function saveLineup(input: LineupInput, projectPath?: string | null) {
  const file = filesOf(projectPath).openwaggle
  const id = input.id ?? LineupId(globalThis.crypto.randomUUID())
  const saved: Lineup[] = []
  await patch(file, (current) => {
    const isExisting = (entry: StoredEntry) => entry.lineup?.id === id
    const existing = current.entries.find(isExisting)?.lineup ?? null
    const now = Date.now()
    const lineup: Lineup = {
      id,
      name: input.name.trim(),
      models: input.models,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    const savedEntry: StoredEntry = { lineup, raw: null }
    if (!existing && current.entries.length >= MAX_LINEUPS_PER_FILE) {
      throw new Error(`Delete a Lineup first: at most ${String(MAX_LINEUPS_PER_FILE)} are kept.`)
    }
    const entries = existing
      ? current.entries.map((entry) => (isExisting(entry) ? savedEntry : entry))
      : [...current.entries, savedEntry]
    saved.push(lineup)
    return withEntries(current, file, entries)
  })
  const [lineup] = saved
  if (!lineup) throw new Error('The Lineup was not saved.')
  return lineup
}

/**
 * Deletes from the `.openwaggle/waggle.json` of the scope. A Lineup that the scope's Pi file holds
 * is not the app's to remove, so the file records its id in `removedLineups` and the scope stops
 * listing it. `pi` ignores the record.
 */
async function deleteLineup(id: LineupId, projectPath?: string | null) {
  const files = filesOf(projectPath)
  const [pi, current] = await Promise.all([readSafe(files.pi), readSettings(files.openwaggle)])
  const holds = (settings: StoredSettings) => settings.entries.some((e) => e.lineup?.id === id)
  if (!holds(pi) && !holds(current)) return
  await patch(files.openwaggle, (latest) =>
    withEntries(
      latest,
      files.openwaggle,
      latest.entries.filter((entry) => entry.lineup?.id !== id),
      holds(pi) ? id : undefined,
    ),
  )
}

/** The page-wide defaults come from the user's files: OpenWaggle's, else Pi's, else the starting ones. */
async function getDefaults() {
  const user = userFiles()
  for (const file of [user.openwaggle, user.pi]) {
    const settings = await readSafe(file)
    const defaults = readDefaults(file, settings.fields)
    if (defaults) return defaults
  }
  return DEFAULT_PARALLEL_WAGGLE_DEFAULTS
}

function setDefaults(defaults: ParallelWaggleDefaults) {
  const file = userFiles().openwaggle
  return patch(file, (current) => ({ ...current.fields, [DEFAULTS_KEY]: defaults })).then(
    () => defaults,
  )
}

/**
 * The default Lineup a scope resolves to: the project's own choice (`.openwaggle` over `.pi`)
 * when it made one, else the user's, and then only when that id names a Lineup the scope can see.
 * A default that names none resolves to none; it does not fall back to the other scope's.
 */
async function defaultLineup(projectPath?: string | null) {
  const { layers } = await readLayers(projectPath)
  // The highest file that chose one: the project's before the user's, `.openwaggle` before `.pi`.
  const id = layers
    .toReversed()
    .map((layer) => readDefaultLineupId(layer.fields))
    .find((chosen) => chosen !== null)
  return visible(layers).find((lineup) => lineup.id === id) ?? null
}

/**
 * Makes `id` the default Lineup of the scope, in its `.openwaggle/waggle.json`, or, with `null`,
 * takes the scope's choice away (a project then follows the user's). An id that names no Lineup
 * the scope lists resolves to none (`getDefaultLineup`).
 */
async function chooseLineup(id: LineupId | null, projectPath?: string | null) {
  // A null id clears the choice: the stored `undefined` is left out of the JSON.
  await patch(filesOf(projectPath).openwaggle, (current) => ({
    ...current.fields,
    [DEFAULT_LINEUP_KEY]: id ?? undefined,
  }))
}

export const SettingsParallelWaggleRepositoryLive = Layer.succeed(
  ParallelWaggleSettingsRepository,
  ParallelWaggleSettingsRepository.of({
    listLineups: (projectPath) => Effect.promise(() => listLineups(projectPath)),
    saveLineup: (lineup, projectPath) => Effect.promise(() => saveLineup(lineup, projectPath)),
    deleteLineup: (id, projectPath) => Effect.promise(() => deleteLineup(id, projectPath)),
    getDefaults: () => Effect.promise(() => getDefaults()),
    setDefaults: (defaults) => Effect.promise(() => setDefaults(defaults)),
    getDefaultLineup: (projectPath) => Effect.promise(() => defaultLineup(projectPath)),
    setDefaultLineup: (id, projectPath) => Effect.promise(() => chooseLineup(id, projectPath)),
  }),
)
