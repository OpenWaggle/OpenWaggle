import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { describe, expect, it } from 'vitest'
import { CURRENT_SETTINGS_KEYS, SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS } from '../keys'
import { validatePersistedSettings } from '../persisted-validation'
import { collectSettingsPatchWrites } from '../persistence-plan'
import { buildNextSettingsSnapshot, buildSettingsSnapshot } from '../snapshot'

describe('use Git host avatars as project icons setting', () => {
  it('is a current persisted key that defaults to on', () => {
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS)
    expect(DEFAULT_SETTINGS.useGitHostProjectAvatars).toBe(true)
    expect(buildSettingsSnapshot({}).settings.useGitHostProjectAvatars).toBe(true)
  })

  it('reads a saved off switch', () => {
    const settings = buildSettingsSnapshot({
      [SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS]: false,
    }).settings

    expect(settings.useGitHostProjectAvatars).toBe(false)
  })

  it('persists an explicit change and nothing else', () => {
    const next = buildNextSettingsSnapshot(DEFAULT_SETTINGS, { useGitHostProjectAvatars: false })

    expect(next.useGitHostProjectAvatars).toBe(false)
    expect(collectSettingsPatchWrites({ useGitHostProjectAvatars: false }, next)).toEqual([
      { key: SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS, value: false },
    ])
  })

  it('keeps the current value when a patch does not touch it', () => {
    const current = { ...DEFAULT_SETTINGS, useGitHostProjectAvatars: false }
    const next = buildNextSettingsSnapshot(current, { diffWrapLines: true })

    expect(next.useGitHostProjectAvatars).toBe(false)
    expect(collectSettingsPatchWrites({ diffWrapLines: true }, next)).not.toContainEqual(
      expect.objectContaining({ key: SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS }),
    )
  })

  it('rejects a present non-boolean value', () => {
    expect(() =>
      validatePersistedSettings({ [SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS]: 'false' }),
    ).toThrow(/useGitHostProjectAvatars/u)
  })
})
