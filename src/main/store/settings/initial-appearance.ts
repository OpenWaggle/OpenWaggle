import {
  DEFAULT_APPEARANCE_PREFERENCES,
  LEGACY_APPEARANCE_CHOICE,
} from '@shared/types/appearance-preferences'
import type { Settings } from '@shared/types/settings'
import { isRecord } from '@shared/utils/validation'
import { SETTINGS_KEY_APPEARANCE_PREFERENCES } from './keys'
import type { SettingsPatchWrite } from './settings-patch-writes'
import type { buildSettingsSnapshot } from './snapshot'

/** The saved settings as the store reads them, before any default fills them in. */
type StoredSettings = Parameters<typeof buildSettingsSnapshot>[0]

/**
 * Whether the settings store has nothing saved: the first read of a new install. Every start saves
 * the first-time defaults (`collectInitialDefaultWrites`), so an install that started once before
 * always has saved settings, even if the person never changed one.
 */
export function isNewInstall(storedSettings: StoredSettings) {
  return Object.keys(storedSettings).length === 0
}

/** Whether the saved Appearance preferences already hold a choice of System, Light or Dark. */
function hasSavedAppearanceChoice(storedSettings: StoredSettings) {
  const saved = storedSettings[SETTINGS_KEY_APPEARANCE_PREFERENCES]
  return isRecord(saved) && Object.hasOwn(saved, 'appearance')
}

/**
 * The saved settings with an Appearance choice, for an install that has never saved one (ADR 0105).
 *
 * A new install (nothing saved) follows the operating system. An install that saved settings
 * before the switch shipped was dark, so it keeps Dark: the light Appearance must not reach a
 * current user whose system is light without them choosing it. The rest of the saved Appearance
 * preferences stay as they were. `collectInitialDefaultWrites` saves the result on the first read,
 * so an install is decided once.
 */
export function withInitialAppearance(settings: StoredSettings, newInstall: boolean) {
  if (hasSavedAppearanceChoice(settings)) return settings
  const saved = settings[SETTINGS_KEY_APPEARANCE_PREFERENCES]
  return {
    ...settings,
    [SETTINGS_KEY_APPEARANCE_PREFERENCES]: {
      ...(isRecord(saved) ? saved : {}),
      appearance: newInstall ? DEFAULT_APPEARANCE_PREFERENCES.appearance : LEGACY_APPEARANCE_CHOICE,
    },
  }
}

/** The Appearance choice, saved with the first read when the install has none saved. */
export function appendInitialAppearanceWrite(
  writes: SettingsPatchWrite[],
  storedSettings: StoredSettings,
  settings: Settings,
) {
  if (hasSavedAppearanceChoice(storedSettings)) return
  writes.push({ key: SETTINGS_KEY_APPEARANCE_PREFERENCES, value: settings.appearancePreferences })
}
