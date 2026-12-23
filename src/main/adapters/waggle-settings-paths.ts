import {
  type PiWaggleRemovable,
  piWaggleRemovals,
  readPiWagglePresetsFileData,
} from '@openwaggle/pi-waggle/preset-storage'
import { createLogger } from '../logger'
import { platformPath } from '../platform/platform-services'
import { describeError } from '../utils/describe-error'
import { homeDirectory } from './platform/platform-info'

const logger = createLogger('waggle-settings')
const PRESETS_FILE = 'waggle-presets.json'
const PARALLEL_FILE = 'parallel-waggle.json'
const SETTINGS_FILE = 'waggle.json'

/**
 * The Waggle settings files of one scope, lowest priority first (ADR 0103): the legacy
 * `waggle-presets.json` that `pi-waggle` shipped and the legacy `parallel-waggle.json` that a
 * release before this change may carry, both read and never written; Pi's `waggle.json`, which
 * only `pi-waggle` writes; and OpenWaggle's, the only file the app writes. `legacy` holds
 * Sequential presets alone and `legacyParallel` Lineups and defaults alone, as top-level keys. The
 * other two hold both sections.
 */
export interface WaggleSettingsScopeFiles {
  readonly legacy: string
  readonly legacyParallel: string
  readonly pi: string
  readonly openwaggle: string
}

function scopeFiles(piDirectory: string, openwaggleDirectory: string) {
  const files: WaggleSettingsScopeFiles = {
    legacy: platformPath().join(piDirectory, PRESETS_FILE),
    legacyParallel: platformPath().join(piDirectory, PARALLEL_FILE),
    pi: platformPath().join(piDirectory, SETTINGS_FILE),
    openwaggle: platformPath().join(openwaggleDirectory, SETTINGS_FILE),
  }
  return files
}

/** `~/.pi/agent/`'s legacy files and `waggle.json`, and `~/.openwaggle/waggle.json`. */
export function userWaggleFiles() {
  const home = homeDirectory()
  return scopeFiles(
    platformPath().join(home, '.pi', 'agent'),
    platformPath().join(home, '.openwaggle'),
  )
}

/** `<project>/.pi/`'s legacy files and `waggle.json`, and `<project>/.openwaggle/waggle.json`. */
export function projectWaggleFiles(projectPath: string) {
  return scopeFiles(
    platformPath().join(projectPath, '.pi'),
    platformPath().join(projectPath, '.openwaggle'),
  )
}

/** The user's files, or with a project path the project's. */
export function waggleFilesOf(projectPath?: string | null) {
  return projectPath ? projectWaggleFiles(projectPath) : userWaggleFiles()
}

/** `read` of `file`, or `fallback` when it fails, with a warning: a bad file never blocks a list. */
export function readOrFallback<A>(file: string, read: (file: string) => Promise<A>, fallback: A) {
  return read(file).catch((error: unknown) => {
    logger.warn('Failed to read a Waggle settings file', { file, error: describeError(error) })
    return fallback
  })
}

/** The legacy presets file, read as `pi-waggle` reads it, with its warnings in the app's log. */
export function readLegacyPresets(file: string) {
  return readPiWagglePresetsFileData(file, (message, warnedFile) => {
    logger.warn(message, { file: warnedFile })
  })
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * `section` with a record of `entry` in its `key` list, replacing an earlier record of the same id.
 * A section that is present and not an object is refused, so it is never overwritten; `label`
 * names it in the message.
 */
export function withRemoved(
  section: unknown,
  key: string,
  entry: PiWaggleRemovable,
  label: string,
) {
  if (section !== undefined && !isObject(section)) {
    throw new Error(`${label} is not an object, so it was left as it is.`)
  }
  const records = piWaggleRemovals(section, key).set(entry.id, entry.updatedAt)
  return {
    ...(isObject(section) ? section : {}),
    [key]: [...records].map(([id, fingerprint]) => ({ id, fingerprint })),
  }
}
