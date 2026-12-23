import {
  DEFAULT_PARALLEL_WAGGLE_DEFAULTS,
  MAX_LINEUPS_PER_FILE,
} from '@shared/constants/parallel-waggle'
import { parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import { lineupSchema, parallelWaggleDefaultsSchema } from '@shared/schemas/parallel-waggle'
import { jsonObjectSchema } from '@shared/schemas/validation'
import { LineupId } from '@shared/types/brand'
import type { JsonObject, JsonValue } from '@shared/types/json'
import type { Lineup, LineupInput, ParallelWaggleDefaults } from '@shared/types/parallel-waggle'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Path from 'effect/Path'
import { createLogger } from '../logger'
import { isNotFound, withFileSystem } from '../platform/platform-file-errors'
import { platformPath } from '../platform/platform-services'
import { ParallelWaggleSettingsRepository } from '../ports/parallel-waggle-settings-repository'
import { describeError } from '../utils/describe-error'
import { homeDirectory } from './platform/platform-info'

const logger = createLogger('parallel-waggle-settings-repository')

const FILE_NAME = 'parallel-waggle.json'
const PI_CONFIG_DIR = '.pi'
const PI_AGENT_DIR = 'agent'
const JSON_INDENT_SPACES = 2
const LINEUPS_KEY = 'lineups'
const DEFAULTS_KEY = 'defaults'
/** Settings are the person's alone, as Pi's own files in these folders are. */
const FILE_MODE = 0o600

/**
 * One entry of a file's `lineups`: the Lineup it decodes to, or, when it does not decode, the raw
 * JSON as stored so a write puts it back unchanged.
 */
type StoredEntry =
  | { readonly lineup: Lineup; readonly raw: null }
  | { readonly lineup: null; readonly raw: JsonValue }

/**
 * What one file holds, kept whole so a write puts back everything it did not change. The user's
 * file (`~/.pi/agent/parallel-waggle.json`) holds Lineups and the page-wide defaults; a project's
 * (`<project>/.pi/parallel-waggle.json`) holds Lineups only, and its `defaults` are never read or
 * written. `fields` is the file's top level as parsed: unknown keys (a newer OpenWaggle's), and
 * `defaults` as stored, even when they cannot be decoded, stay in it. `entries` are the raw items
 * of `lineups` in file order, including the ones that do not decode and those past the cap.
 */
interface StoredSettings {
  readonly fields: JsonObject
  readonly entries: readonly StoredEntry[]
}

const EMPTY_SETTINGS: StoredSettings = { fields: {}, entries: [] }

function userSettingsPath() {
  return platformPath().join(homeDirectory(), PI_CONFIG_DIR, PI_AGENT_DIR, FILE_NAME)
}

function projectSettingsPath(projectPath: string) {
  return platformPath().join(projectPath, PI_CONFIG_DIR, FILE_NAME)
}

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

/**
 * The file's settings; none when it is not there. A file that is not JSON, or whose top level is
 * not an object, fails the read: it is neither read nor, by `writeSettings`, overwritten.
 */
function readSettings(file: string) {
  return withFileSystem((fs) => fs.readFileString(file, 'utf8')).then(
    (text) => {
      const decoded = safeDecodeUnknown(
        jsonObjectSchema,
        text.trim().length > 0 ? parseJsonUnknown(text) : {},
      )
      if (!decoded.success) {
        throw new Error(`${file} does not hold a JSON object, so it was left as it is.`)
      }
      const fields: JsonObject = decoded.data
      return { fields, entries: readEntries(file, fields) }
    },
    (error: unknown) => {
      if (isNotFound(error)) return EMPTY_SETTINGS
      throw error
    },
  )
}

/**
 * Writes through a temporary file and a rename, so a reader never sees half a file. Everything
 * the settings hold but the Lineups goes back as it was read; `defaults`, when given, replaces
 * the stored ones.
 */
function writeSettings(
  file: string,
  settings: StoredSettings,
  entries: readonly StoredEntry[],
  defaults?: ParallelWaggleDefaults,
) {
  if (LINEUPS_KEY in settings.fields && !Array.isArray(settings.fields[LINEUPS_KEY])) {
    return Promise.reject(
      new Error(`The "${LINEUPS_KEY}" in ${file} is not a list, so the file was left as it is.`),
    )
  }
  const body = {
    ...settings.fields,
    [LINEUPS_KEY]: entries.map((entry) => entry.lineup ?? entry.raw),
    ...(defaults === undefined ? {} : { [DEFAULTS_KEY]: defaults }),
  }
  return withFileSystem((fs) =>
    Effect.gen(function* () {
      const path = yield* Path.Path
      const temporary = `${file}.${globalThis.crypto.randomUUID()}.tmp`
      yield* fs.makeDirectory(path.dirname(file), { recursive: true })
      yield* fs
        .writeFileString(temporary, `${JSON.stringify(body, null, JSON_INDENT_SPACES)}\n`, {
          mode: FILE_MODE,
        })
        .pipe(
          Effect.andThen(fs.rename(temporary, file)),
          Effect.tapError(() => Effect.ignore(fs.remove(temporary, { force: true }))),
        )
    }),
  )
}

/** One read-change-write at a time per file, so two saves in a row both land. */
const fileQueues = new Map<string, Promise<unknown>>()

function inFileQueue<A>(file: string, work: () => Promise<A>) {
  const previous = fileQueues.get(file) ?? Promise.resolve()
  const run = previous.then(work, work)
  fileQueues.set(file, run)
  return run.finally(() => {
    if (fileQueues.get(file) === run) fileQueues.delete(file)
  })
}

function projectScopedFile(projectPath?: string | null) {
  return projectPath ? projectSettingsPath(projectPath) : userSettingsPath()
}

async function listLineups(projectPath?: string | null) {
  const readTolerantly = (file: string) =>
    readSettings(file).catch((error: unknown) => {
      logger.warn('Failed to read Lineups', { file, error: describeError(error) })
      return EMPTY_SETTINGS
    })
  const [user, project] = await Promise.all([
    readTolerantly(userSettingsPath()),
    projectPath ? readTolerantly(projectSettingsPath(projectPath)) : EMPTY_SETTINGS,
  ])
  const userLineups = decodeLineups(user.entries)
  const projectLineups = decodeLineups(project.entries)
  const projectIds = new Set(projectLineups.map((lineup) => lineup.id))
  return [...userLineups.filter((lineup) => !projectIds.has(lineup.id)), ...projectLineups]
}

function saveLineup(input: LineupInput, projectPath?: string | null) {
  const file = projectScopedFile(projectPath)
  return inFileQueue(file, async () => {
    const current = await readSettings(file)
    const id = input.id ?? LineupId(globalThis.crypto.randomUUID())
    const isExisting = (entry: StoredEntry) => entry.lineup?.id === id
    const existing = current.entries.find(isExisting)?.lineup ?? null
    const now = Date.now()
    const saved: Lineup = {
      id,
      name: input.name.trim(),
      models: input.models,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    const savedEntry: StoredEntry = { lineup: saved, raw: null }
    if (!existing && current.entries.length >= MAX_LINEUPS_PER_FILE) {
      throw new Error(`Delete a Lineup first: at most ${String(MAX_LINEUPS_PER_FILE)} are kept.`)
    }
    const entries = existing
      ? current.entries.map((entry) => (isExisting(entry) ? savedEntry : entry))
      : [...current.entries, savedEntry]
    await writeSettings(file, current, entries)
    return saved
  })
}

function deleteLineup(id: LineupId, projectPath?: string | null) {
  const file = projectScopedFile(projectPath)
  return inFileQueue(file, async () => {
    const current = await readSettings(file)
    const entries = current.entries.filter((entry) => entry.lineup?.id !== id)
    if (entries.length === current.entries.length) return
    await writeSettings(file, current, entries)
  })
}

async function getDefaults() {
  const file = userSettingsPath()
  const settings = await readSettings(file).catch((error: unknown) => {
    logger.warn('Failed to read the Parallel Waggle defaults', {
      file,
      error: describeError(error),
    })
    return EMPTY_SETTINGS
  })
  return readDefaults(file, settings.fields) ?? DEFAULT_PARALLEL_WAGGLE_DEFAULTS
}

function setDefaults(defaults: ParallelWaggleDefaults) {
  const file = userSettingsPath()
  return inFileQueue(file, async () => {
    const current = await readSettings(file)
    await writeSettings(file, current, current.entries, defaults)
    return defaults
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
  }),
)
