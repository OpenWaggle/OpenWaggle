import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import {
  SETTINGS_KEY_DEFAULT_AUTHORIZATION_MODE,
  SETTINGS_KEY_DEFAULT_MODEL,
  SETTINGS_KEY_UPDATE_CHANNEL,
} from './keys'
import type { SettingsPatchWrite } from './persistence-plan'
import type { buildSettingsSnapshot } from './snapshot'

/**
 * The default access mode before Ask for Approval (ADR 0023 amendment, 2026-12-15). Until then the
 * app saved no access mode unless the person picked one, so an install that never picked one ran
 * with full access by inheriting it.
 */
const LEGACY_DEFAULT_AUTHORIZATION_MODE: AgentAuthorizationMode = 'yolo'

/**
 * The saved settings with an access mode, for an install that has never saved one.
 *
 * A new install (nothing saved yet) gets the shipped default, Ask for Approval. An install that has
 * saved other settings but no access mode was running with full access as the old default, so it
 * keeps YOLO: changing the default must not change what an agent may do on someone's existing
 * install without them choosing it. `collectInitialDefaultWrites` saves the result on the first
 * read, so this decides once per install and a later change of the default leaves it alone.
 */
export function withInitialAuthorizationMode(
  storedSettings: Parameters<typeof buildSettingsSnapshot>[0],
) {
  if (storedSettings[SETTINGS_KEY_DEFAULT_AUTHORIZATION_MODE] !== undefined) return storedSettings
  const isNewInstall = Object.keys(storedSettings).length === 0
  return {
    ...storedSettings,
    [SETTINGS_KEY_DEFAULT_AUTHORIZATION_MODE]: isNewInstall
      ? DEFAULT_SETTINGS.defaultAuthorizationMode
      : LEGACY_DEFAULT_AUTHORIZATION_MODE,
  }
}

/** Values resolved from runtime context that must become durable after the first successful read. */
export function collectInitialDefaultWrites(
  storedSettings: Readonly<Record<string, unknown>>,
  settings: Settings,
) {
  const writes: SettingsPatchWrite[] = []
  if (storedSettings[SETTINGS_KEY_DEFAULT_AUTHORIZATION_MODE] === undefined) {
    writes.push({
      key: SETTINGS_KEY_DEFAULT_AUTHORIZATION_MODE,
      value: settings.defaultAuthorizationMode,
    })
  }
  if (settings.selectedModel !== storedSettings[SETTINGS_KEY_DEFAULT_MODEL]) {
    writes.push({ key: SETTINGS_KEY_DEFAULT_MODEL, value: settings.selectedModel })
  }
  if (storedSettings[SETTINGS_KEY_UPDATE_CHANNEL] === undefined) {
    writes.push({ key: SETTINGS_KEY_UPDATE_CHANNEL, value: settings.updateChannel })
  }
  return writes
}
