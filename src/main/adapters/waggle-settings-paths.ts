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

function scopeFiles(root: string, piFolder: readonly string[], openwaggleFolder: string) {
  const { join } = platformPath()
  const files: WaggleSettingsScopeFiles = {
    legacy: join(root, ...piFolder, PRESETS_FILE),
    pi: join(root, ...piFolder, SETTINGS_FILE),
    openwaggle: join(root, openwaggleFolder, SETTINGS_FILE),
  }
  return files
}

/** `~/.pi/agent/waggle-presets.json`, `~/.pi/agent/waggle.json` and `~/.openwaggle/waggle.json`. */
export function userFiles() {
  return scopeFiles(homeDirectory(), ['.pi', 'agent'], '.openwaggle')
}

/** `<project>/.pi/waggle-presets.json`, `<project>/.pi/waggle.json` and `<project>/.openwaggle/waggle.json`. */
export function projectFiles(projectPath: string) {
  return scopeFiles(projectPath, ['.pi'], '.openwaggle')
}

/** The user's files, or with a project path the project's. */
export function filesOf(projectPath?: string | null) {
  return projectPath ? projectFiles(projectPath) : userFiles()
}

/** `read` of `file`, or `fallback` when it fails, with a warning: a bad file never blocks a list. */
export function readOr<A>(file: string, read: (file: string) => Promise<A>, fallback: A) {
  return read(file).catch((error: unknown) => {
    logger.warn('Unreadable Waggle file', { file, error: describeError(error) })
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
