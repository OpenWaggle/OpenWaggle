import {
  isPiWaggleRemoved,
  type PiWaggleSettingsFields,
  piWaggleNewerWins,
  piWaggleRemovals,
  readPiWaggleSettingsFields,
} from '@openwaggle/pi-waggle/preset-storage'
import { safeDecodeUnknown } from '@shared/schema'
import { lineupSchema, parallelWaggleDefaultsSchema } from '@shared/schemas/parallel-waggle'
import { jsonObjectSchema } from '@shared/schemas/validation'
import { LineupId } from '@shared/types/brand'
import type { JsonObject, JsonValue } from '@shared/types/json'
import type { Lineup } from '@shared/types/parallel-waggle'
import { createLogger } from '../logger'
import {
  projectWaggleFiles,
  readOrFallback,
  userWaggleFiles,
  type WaggleSettingsScopeFiles,
} from './waggle-settings-paths'

const logger = createLogger('parallel-waggle-settings-repository')

export const PARALLEL_KEY = 'parallel'
export const LINEUPS_KEY = 'lineups'
export const DEFAULTS_KEY = 'defaults'
export const DEFAULT_LINEUP_KEY = 'defaultLineup'
export const REMOVED_KEY = 'removedLineups'

/**
 * One entry of a file's `parallel.lineups`: the Lineup it decodes to, or, when it does not decode,
 * the raw JSON as stored so a write puts it back unchanged.
 */
export type StoredEntry =
  | { readonly lineup: Lineup; readonly raw: null }
  | { readonly lineup: null; readonly raw: JsonValue }

/**
 * What one file's `parallel` section holds, kept whole so a write puts back everything it did not
 * change. `fields` is the section as parsed: unknown keys (a newer OpenWaggle's), and `defaults`
 * as stored, even when they cannot be decoded, stay in it. `entries` are the raw items of
 * `lineups` in file order, including the ones that do not decode and those past the cap. The
 * file's other sections (`sequential` first) are never read here, and a write keeps them.
 */
export interface StoredSettings {
  readonly fields: JsonObject
  readonly entries: readonly StoredEntry[]
}

export const EMPTY_SETTINGS: StoredSettings = { fields: {}, entries: [] }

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

export function decodeLineups(entries: readonly StoredEntry[]) {
  return entries.flatMap((entry) => (entry.lineup ? [entry.lineup] : []))
}

export function readDefaults(file: string, fields: JsonObject) {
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

export function readDefaultLineupId(fields: JsonObject) {
  const id = fields[DEFAULT_LINEUP_KEY]
  return typeof id === 'string' && id ? LineupId(id) : null
}

/** The settings a `parallel` section holds; the section is refused when it is not an object. */
function sectionSettings(file: string, section: unknown, label: string) {
  const decoded = safeDecodeUnknown(jsonObjectSchema, section)
  if (!decoded.success) {
    throw new Error(`${file}: ${label} is not an object, so it was left as it is.`)
  }
  const fields: JsonObject = decoded.data
  return { fields, entries: readEntries(file, fields) }
}

/** The `parallel` section of one file, from its top-level keys; none when it has no section. */
export function parallelSettings(file: string, topLevel: PiWaggleSettingsFields) {
  const section = topLevel[PARALLEL_KEY]
  if (section === undefined) return EMPTY_SETTINGS
  return sectionSettings(file, section, `"${PARALLEL_KEY}"`)
}

/**
 * The file's `parallel` settings; none when it is not there. A file that is not JSON, or whose top
 * level or `parallel` is not an object, fails the read: it is neither read nor overwritten.
 */
export async function readSettings(file: string) {
  return parallelSettings(file, await readPiWaggleSettingsFields(file))
}

export function readTolerantly(file: string) {
  return readOrFallback(file, readSettings, EMPTY_SETTINGS)
}

/**
 * The legacy `parallel-waggle.json`: Lineups and `defaults` as top-level keys, so the whole file is
 * what a `parallel` section is elsewhere. A release before ADR 0103 may have written one. It is
 * read and never written.
 */
export function readLegacyTolerantly(file: string) {
  return readOrFallback(
    file,
    async (legacy) => sectionSettings(legacy, await readPiWaggleSettingsFields(legacy), 'the file'),
    EMPTY_SETTINGS,
  )
}

/** What one scope's three Lineup files hold, lowest priority first. */
export interface ScopeSettings {
  readonly legacy: StoredSettings
  readonly pi: StoredSettings
  readonly openwaggle: StoredSettings
}

export async function readScope(files: WaggleSettingsScopeFiles) {
  const [legacy, pi, openwaggle] = await Promise.all([
    readLegacyTolerantly(files.legacyParallel),
    readTolerantly(files.pi),
    readTolerantly(files.openwaggle),
  ])
  const scope: ScopeSettings = { legacy, pi, openwaggle }
  return scope
}

/** The user's scope and, with a project, the project's, lowest priority first (ADR 0103). */
export function readScopes(projectPath?: string | null) {
  return Promise.all([
    readScope(userWaggleFiles()),
    ...(projectPath ? [readScope(projectWaggleFiles(projectPath))] : []),
  ])
}

/** `layers` as one list, lowest first, where a Lineup of the same id in a later layer replaces it. */
function overriddenBy(layers: readonly (readonly Lineup[])[]) {
  return layers.flatMap((layer, index) => {
    const overriding = new Set(
      layers.slice(index + 1).flatMap((higher) => higher.map((lineup) => lineup.id)),
    )
    return layer.filter((lineup) => !overriding.has(lineup.id))
  })
}

/** What the scope's lower files, the legacy `parallel-waggle.json` then Pi's, list: Pi's replaces the legacy one of an id. */
export function lowerLineups(scope: ScopeSettings) {
  return overriddenBy([decodeLineups(scope.legacy.entries), decodeLineups(scope.pi.entries)])
}

/**
 * The lower files' Lineups that the scope still shows: the OpenWaggle file's `removedLineups` hides
 * a Lineup only while it has the recorded `updatedAt` (ADR 0103).
 */
function shownLowerLineups(scope: ScopeSettings) {
  const removed = piWaggleRemovals(scope.openwaggle.fields, REMOVED_KEY)
  return lowerLineups(scope).filter((lineup) => !isPiWaggleRemoved(removed, lineup))
}

/**
 * What one scope lists, lowest priority first: its lower files' Lineups and its OpenWaggle file's.
 * For an id both hold, the greater `updatedAt` wins and a tie goes to the OpenWaggle file, so an
 * edit that `pi` or the app made reaches the other (ADR 0103).
 */
function scopeLineups(scope: ScopeSettings) {
  const wins = piWaggleNewerWins(decodeLineups(scope.openwaggle.entries), shownLowerLineups(scope))
  return [wins.other, wins.own]
}

/** The Lineups the scopes list, lowest priority first: each scope's lower files, then its OpenWaggle file. */
export function visibleLineups(scopes: readonly ScopeSettings[]) {
  return overriddenBy(scopes.flatMap(scopeLineups))
}
