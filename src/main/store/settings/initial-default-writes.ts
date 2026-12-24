import type { AgentAuthorizationMode } from '@shared/types/agent-authorization'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import {
  SETTINGS_KEY_DEFAULT_AUTHORIZATION_MODE,
  SETTINGS_KEY_DEFAULT_MODEL,
  SETTINGS_KEY_MEMORY_EXISTING_USER_SETUP,
  SETTINGS_KEY_MEMORY_IN_CHATS,
  SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS,
  SETTINGS_KEY_UPDATE_CHANNEL,
} from './keys'
import { appendInitialAppearanceWrite, isNewInstall } from './initial-appearance'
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
  return {
    ...storedSettings,
    [SETTINGS_KEY_DEFAULT_AUTHORIZATION_MODE]: isNewInstall(storedSettings)
      ? DEFAULT_SETTINGS.defaultAuthorizationMode
      : LEGACY_DEFAULT_AUTHORIZATION_MODE,
  }
}

/** Whether the profile held any Session when this version first read its settings. */
export type MemorySetupProfile = 'new' | 'existing'

/** The saved settings as the store reads them, before any default fills them in. */
type StoredSettings = Parameters<typeof buildSettingsSnapshot>[0]

/**
 * Whether the first-time Memory decision is still to be made: true until it is saved. Only then
 * does the settings store need to know whether the profile holds Sessions.
 */
export function needsInitialMemorySetup(storedSettings: StoredSettings) {
  return storedSettings[SETTINGS_KEY_MEMORY_EXISTING_USER_SETUP] === undefined
}

/**
 * The saved settings with Memory's first-time choice (#622 decision 17), for a profile that has
 * never saved one.
 *
 * A profile with no Sessions is a new user: notes on in Chats and Personal notes used in
 * projects, with no setup step. A profile that already has Sessions is an existing user: both
 * switches saved off, and `pending` asks the window to offer them once in a dialog. A profile that
 * saved either switch before (a build from before Memory shipped) has made its choice, so it keeps
 * it and gets no dialog. `collectInitialDefaultWrites` saves the result on the first read, so a
 * profile is decided once, and its later Sessions never turn a new user into an existing one.
 */
export function withInitialMemorySetup(
  storedSettings: StoredSettings,
  profile: MemorySetupProfile,
) {
  if (!needsInitialMemorySetup(storedSettings)) return storedSettings
  const chose =
    storedSettings[SETTINGS_KEY_MEMORY_IN_CHATS] !== undefined ||
    storedSettings[SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS] !== undefined
  if (chose) return { ...storedSettings, [SETTINGS_KEY_MEMORY_EXISTING_USER_SETUP]: 'not-needed' }
  const existing = profile === 'existing'
  return {
    ...storedSettings,
    [SETTINGS_KEY_MEMORY_IN_CHATS]: !existing,
    [SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS]: !existing,
    [SETTINGS_KEY_MEMORY_EXISTING_USER_SETUP]: existing ? 'pending' : 'not-needed',
  }
}

/** Memory's first-time choice, saved with the first read: only the keys still unsaved. */
function appendInitialMemoryWrites(
  writes: SettingsPatchWrite[],
  storedSettings: StoredSettings,
  settings: Settings,
) {
  if (!needsInitialMemorySetup(storedSettings)) return
  const values: readonly SettingsPatchWrite[] = [
    { key: SETTINGS_KEY_MEMORY_IN_CHATS, value: settings.memoryInChats },
    {
      key: SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS,
      value: settings.memoryPersonalNotesInProjects,
    },
    { key: SETTINGS_KEY_MEMORY_EXISTING_USER_SETUP, value: settings.memoryExistingUserSetup },
  ]
  writes.push(...values.filter((write) => storedSettings[write.key] === undefined))
}

/** Values resolved from runtime context that must become durable after the first successful read. */
export function collectInitialDefaultWrites(storedSettings: StoredSettings, settings: Settings) {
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
  appendInitialMemoryWrites(writes, storedSettings, settings)
  appendInitialAppearanceWrite(writes, storedSettings, settings)
  return writes
}
