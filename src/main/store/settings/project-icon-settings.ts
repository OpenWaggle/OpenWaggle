/**
 * The global `useGitHostProjectAvatars` setting: on by default. While it is off, no project icon
 * lookup asks the network for a Git host owner's avatar; icons found in the project still work.
 */
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

function resolveUseGitHostProjectAvatars(raw: unknown) {
  return typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS.useGitHostProjectAvatars
}

export function resolveStoredProjectIconSettings(storedSettings: {
  readonly [SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS]?: unknown
}) {
  return {
    useGitHostProjectAvatars: resolveUseGitHostProjectAvatars(
      storedSettings[SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS],
    ),
  }
}

export function resolveNextProjectIconSettings(current: Settings, partial: Partial<Settings>) {
  return {
    useGitHostProjectAvatars:
      typeof partial.useGitHostProjectAvatars === 'boolean'
        ? partial.useGitHostProjectAvatars
        : current.useGitHostProjectAvatars,
  }
}

export function appendProjectIconSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.useGitHostProjectAvatars !== undefined,
    SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS,
    next.useGitHostProjectAvatars,
  )
}
