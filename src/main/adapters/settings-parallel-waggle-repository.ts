import {
  type PiWaggleSettingsFields,
  readPiWaggleSettingsFields,
  updatePiWaggleSettingsFields,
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
import { describeError } from '../utils/describe-error'
import { projectWaggleSettingsFiles, userWaggleSettingsFiles } from './waggle-settings-paths'

const logger = createLogger('parallel-waggle-settings-repository')

const PARALLEL_KEY = 'parallel'
const LINEUPS_KEY = 'lineups'
const DEFAULTS_KEY = 'defaults'
const DEFAULT_LINEUP_KEY = 'defaultLineup'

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
      logger.warn('Skipped a Lineup that could not be read', { file, issues: decoded.issues })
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
  logger.warn('Ignored Parallel Waggle defaults that could not be read', {
    file,
    issues: decoded.issues,
  })
  return null
}

function readDefaultLineupId(fields: JsonObject) {
  const id = fields[DEFAULT_LINEUP_KEY]
  return typeof id === 'string' && id.trim().length > 0 ? LineupId(id) : null
}

/** The `parallel` section of one file, from its top-level keys; none when it has no section. */
function parallelSettings(file: string, topLevel: PiWaggleSettingsFields) {
  const section = topLevel[PARALLEL_KEY]
  if (section === undefined) return EMPTY_SETTINGS
  const decoded = safeDecodeUnknown(jsonObjectSchema, section)
  if (!decoded.success) {
    throw new Error(`The "${PARALLEL_KEY}" in ${file} is not an object, so it was left as it is.`)
  }
  const fields: JsonObject = decoded.data
  return { fields, entries: readEntries(file, fields) }
}

/**
 * The file's `parallel` settings; none when it is not there. A file that is not JSON, or whose top
 * level or `parallel` is not an object, fails the read: it is neither read nor overwritten.
 */
async function readSettings(file: string) {
  return parallelSettings(file, await readPiWaggleSettingsFields(file))
}

async function readTolerantly(file: string, what: string) {
  try {
    return await readSettings(file)
  } catch (error) {
    logger.warn(`Failed to read ${what}`, { file, error: describeError(error) })
    return EMPTY_SETTINGS
  }
}

/**
 * Changes one file's `parallel` section in one read-change-write that no other write of the file
 * in this process interleaves with, through a temporary file and a rename. `change` gets what the
 * section holds and answers its new content; every other key of the file goes back as it was.
 */
function updateSettings(file: string, change: (current: StoredSettings) => PiWaggleSettingsFields) {
  return updatePiWaggleSettingsFields(file, (topLevel) => ({
    ...topLevel,
    [PARALLEL_KEY]: change(parallelSettings(file, topLevel)),
  }))
}

/** The section's fields with its `lineups` replaced by `entries`. */
function withEntries(settings: StoredSettings, file: string, entries: readonly StoredEntry[]) {
  if (LINEUPS_KEY in settings.fields && !Array.isArray(settings.fields[LINEUPS_KEY])) {
    throw new Error(`The "${LINEUPS_KEY}" in ${file} is not a list, so the file was left as it is.`)
  }
  return { ...settings.fields, [LINEUPS_KEY]: entries.map((entry) => entry.lineup ?? entry.raw) }
}

/**
 * The files whose `parallel` section a scope reads, lowest priority first (ADR 0103): Pi's then
 * OpenWaggle's, the user's then, with a project, the project's.
 */
function readFiles(projectPath?: string | null) {
  const user = userWaggleSettingsFiles()
  const project = projectPath ? projectWaggleSettingsFiles(projectPath) : null
  return {
    user: [user.pi, user.openwaggle],
    project: project ? [project.pi, project.openwaggle] : [],
  }
}

function writeTarget(projectPath?: string | null) {
  return (projectPath ? projectWaggleSettingsFiles(projectPath) : userWaggleSettingsFiles())
    .openwaggle
}

/** Each file's settings, in the order of `files`. */
function readAll(files: readonly string[], what: string) {
  return Promise.all(files.map((file) => readTolerantly(file, what)))
}

/**
 * The Lineups of the user's files and, with a project, the project's, lowest priority first. A
 * Lineup of a higher-priority file replaces one of the same id from a lower one.
 */
async function listLineups(projectPath?: string | null) {
  const files = readFiles(projectPath)
  const layers = await readAll([...files.user, ...files.project], 'Lineups')
  const lineups = layers.map((layer) => decodeLineups(layer.entries))
  return lineups.flatMap((layer, index) => {
    const overriding = new Set(lineups.slice(index + 1).flatMap((higher) => higher.map(idOf)))
    return layer.filter((lineup) => !overriding.has(lineup.id))
  })
}

function idOf(lineup: Lineup) {
  return lineup.id
}

/** Saves into the `.openwaggle/waggle.json` of the scope, the one Lineups file the app writes. */
async function saveLineup(input: LineupInput, projectPath?: string | null) {
  const file = writeTarget(projectPath)
  const id = input.id ?? LineupId(globalThis.crypto.randomUUID())
  const saved: Lineup[] = []
  await updateSettings(file, (current) => {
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
 * Deletes from the `.openwaggle/waggle.json` of the scope. A Lineup that a Pi file holds is not
 * the app's to remove, and shows again.
 */
async function deleteLineup(id: LineupId, projectPath?: string | null) {
  const file = writeTarget(projectPath)
  const current = await readSettings(file)
  if (!current.entries.some((entry) => entry.lineup?.id === id)) return
  await updateSettings(file, (latest) =>
    withEntries(
      latest,
      file,
      latest.entries.filter((entry) => entry.lineup?.id !== id),
    ),
  )
}

/** The page-wide defaults come from the user's files: OpenWaggle's, else Pi's, else the starting ones. */
async function getDefaults() {
  const user = userWaggleSettingsFiles()
  for (const file of [user.openwaggle, user.pi]) {
    const settings = await readTolerantly(file, 'the Parallel Waggle defaults')
    const defaults = readDefaults(file, settings.fields)
    if (defaults) return defaults
  }
  return DEFAULT_PARALLEL_WAGGLE_DEFAULTS
}

function setDefaults(defaults: ParallelWaggleDefaults) {
  const file = writeTarget()
  return updateSettings(file, (current) => ({ ...current.fields, [DEFAULTS_KEY]: defaults })).then(
    () => defaults,
  )
}

/**
 * The default Lineup a scope resolves to: the project's own choice (`.openwaggle` over `.pi`)
 * when it made one, else the user's, and then only when that id names a Lineup the scope can see.
 * A default that names none resolves to none; it does not fall back to the other scope's.
 */
async function getDefaultLineup(projectPath?: string | null) {
  const files = readFiles(projectPath)
  const [user, project, lineups] = await Promise.all([
    readAll(files.user, 'the default Lineup'),
    readAll(files.project, 'the default Lineup'),
    listLineups(projectPath),
  ])
  const chosen = (layers: readonly StoredSettings[]) =>
    layers.toReversed().find((layer) => readDefaultLineupId(layer.fields) !== null)
  const winner = chosen(project) ?? chosen(user)
  const id = winner ? readDefaultLineupId(winner.fields) : null
  return lineups.find((lineup) => lineup.id === id) ?? null
}

/**
 * Makes `id` the default Lineup of the scope, in its `.openwaggle/waggle.json`, or, with `null`,
 * takes the scope's choice away (a project then follows the user's). A Lineup the scope cannot see
 * cannot be the default.
 */
async function setDefaultLineup(id: LineupId | null, projectPath?: string | null) {
  if (id !== null && !(await listLineups(projectPath)).some((lineup) => lineup.id === id)) {
    throw new Error('Choose a saved Lineup for the default.')
  }
  const file = writeTarget(projectPath)
  if (id === null && readDefaultLineupId((await readSettings(file)).fields) === null) return
  await updateSettings(file, (current) => {
    const others = Object.fromEntries(
      Object.entries(current.fields).filter(([key]) => key !== DEFAULT_LINEUP_KEY),
    )
    return id === null ? others : { ...others, [DEFAULT_LINEUP_KEY]: id }
  })
}

export const SettingsParallelWaggleRepositoryLive = Layer.succeed(
  ParallelWaggleSettingsRepository,
  ParallelWaggleSettingsRepository.of({
    listLineups: (projectPath) => Effect.promise(() => listLineups(projectPath)),
    saveLineup: (lineup, projectPath) => Effect.promise(() => saveLineup(lineup, projectPath)),
    deleteLineup: (id, projectPath) => Effect.promise(() => deleteLineup(id, projectPath)),
    getDefaults: () => Effect.promise(() => getDefaults()),
    setDefaults: (defaults) => Effect.promise(() => setDefaults(defaults)),
    getDefaultLineup: (projectPath) => Effect.promise(() => getDefaultLineup(projectPath)),
    setDefaultLineup: (id, projectPath) => Effect.promise(() => setDefaultLineup(id, projectPath)),
  }),
)
