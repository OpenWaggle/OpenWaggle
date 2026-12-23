import {
  getPiWaggleProjectPresetsPath,
  getPiWaggleProjectSettingsPath,
  getPiWaggleUserPresetsPath,
  getPiWaggleUserSettingsPath,
} from '@openwaggle/pi-waggle/preset-storage'
import { platformPath } from '../platform/platform-services'
import { homeDirectory } from './platform/platform-info'

const OPENWAGGLE_CONFIG_DIR = '.openwaggle'
const WAGGLE_SETTINGS_FILE = 'waggle.json'

/**
 * The Waggle settings files of one scope, lowest priority first (ADR 0103): the legacy
 * `waggle-presets.json` that Pi's `pi-waggle` shipped, which is read and never written; Pi's
 * `waggle.json`, which only `pi-waggle` writes; and OpenWaggle's, the only file the app writes.
 * `legacy` holds Sequential presets alone. The other two hold both sections.
 */
export interface WaggleSettingsScopeFiles {
  readonly legacy: string
  readonly pi: string
  readonly openwaggle: string
}

/** `~/.pi/agent/waggle-presets.json`, `~/.pi/agent/waggle.json` and `~/.openwaggle/waggle.json`. */
export function userWaggleSettingsFiles() {
  const files: WaggleSettingsScopeFiles = {
    legacy: getPiWaggleUserPresetsPath(platformPath().join(homeDirectory(), '.pi', 'agent')),
    pi: getPiWaggleUserSettingsPath(platformPath().join(homeDirectory(), '.pi', 'agent')),
    openwaggle: platformPath().join(homeDirectory(), OPENWAGGLE_CONFIG_DIR, WAGGLE_SETTINGS_FILE),
  }
  return files
}

/** `<project>/.pi/waggle-presets.json`, `<project>/.pi/waggle.json` and `<project>/.openwaggle/waggle.json`. */
export function projectWaggleSettingsFiles(projectPath: string) {
  const files: WaggleSettingsScopeFiles = {
    legacy: getPiWaggleProjectPresetsPath(projectPath),
    pi: getPiWaggleProjectSettingsPath(projectPath),
    openwaggle: platformPath().join(projectPath, OPENWAGGLE_CONFIG_DIR, WAGGLE_SETTINGS_FILE),
  }
  return files
}
