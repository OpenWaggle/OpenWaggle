import { createLogger } from '../logger'
import { platformPath } from '../platform/platform-services'
import { describeError } from '../utils/describe-error'
import { homeDirectory } from './platform/platform-info'

const logger = createLogger('waggle-settings')
const PRESETS_FILE = 'waggle-presets.json'
const SETTINGS_FILE = 'waggle.json'

/**
 * The Waggle settings files of one scope, lowest priority first (ADR 0103): the legacy
 * `waggle-presets.json` that `pi-waggle` shipped, which is read and never written; Pi's
 * `waggle.json`, which only `pi-waggle` writes; and OpenWaggle's, the only file the app writes.
 * `legacy` holds Sequential presets alone. The other two hold both sections.
 */
export interface WaggleSettingsScopeFiles {
  readonly legacy: string
  readonly pi: string
  readonly openwaggle: string
}

function scopeFiles(piDirectory: string, openwaggleDirectory: string) {
  const files: WaggleSettingsScopeFiles = {
    legacy: platformPath().join(piDirectory, PRESETS_FILE),
    pi: platformPath().join(piDirectory, SETTINGS_FILE),
    openwaggle: platformPath().join(openwaggleDirectory, SETTINGS_FILE),
  }
  return files
}

/** `~/.pi/agent/waggle-presets.json`, `~/.pi/agent/waggle.json` and `~/.openwaggle/waggle.json`. */
export function userWaggleFiles() {
  const home = homeDirectory()
  return scopeFiles(
    platformPath().join(home, '.pi', 'agent'),
    platformPath().join(home, '.openwaggle'),
  )
}

/** `<project>/.pi/waggle-presets.json`, `<project>/.pi/waggle.json` and `<project>/.openwaggle/waggle.json`. */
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

/** The ids (a set) a `removed` list of a `waggle.json` section holds (ADR 0103); anything else is ignored. */
export function removedIds(section: unknown, key: string) {
  const list: unknown =
    typeof section === 'object' && section !== null ? Reflect.get(section, key) : []
  const ids: string[] = Array.isArray(list) ? list.filter((id) => typeof id === 'string') : []
  return new Set(ids)
}

/** `section` with `id` added to its `key` list. */
export function withRemoved(section: unknown, key: string, id: string) {
  return {
    ...(typeof section === 'object' ? section : {}),
    [key]: [...removedIds(section, key).add(id)],
  }
}
