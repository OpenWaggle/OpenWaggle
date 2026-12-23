import { platformPath } from '../platform/platform-services'
import { homeDirectory } from './platform/platform-info'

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
