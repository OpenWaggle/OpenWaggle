import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { describe, expect, it } from 'vitest'
import { CURRENT_SETTINGS_KEYS, SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED } from '../keys'
import { validatePersistedSettings } from '../persisted-validation'
import { collectSettingsPatchWrites } from '../persistence-plan'
import { buildNextSettingsSnapshot, buildSettingsSnapshot } from '../snapshot'

describe('github star prompt settings', () => {
  it('is a current persisted key that defaults to false', () => {
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED)
    expect(DEFAULT_SETTINGS.githubStarPromptDismissed).toBe(false)
    expect(buildSettingsSnapshot({}).settings.githubStarPromptDismissed).toBe(false)
  })

  it('reads a saved dismissal', () => {
    const settings = buildSettingsSnapshot({
      [SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED]: true,
    }).settings

    expect(settings.githubStarPromptDismissed).toBe(true)
  })

  it('persists an explicit change and nothing else', () => {
    const next = buildNextSettingsSnapshot(DEFAULT_SETTINGS, { githubStarPromptDismissed: true })

    expect(next.githubStarPromptDismissed).toBe(true)
    expect(collectSettingsPatchWrites({ githubStarPromptDismissed: true }, next)).toEqual([
      { key: SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED, value: true },
    ])
  })

  it('keeps the current value when a patch does not touch it', () => {
    const current = { ...DEFAULT_SETTINGS, githubStarPromptDismissed: true }
    const next = buildNextSettingsSnapshot(current, { diffWrapLines: true })

    expect(next.githubStarPromptDismissed).toBe(true)
    expect(collectSettingsPatchWrites({ diffWrapLines: true }, next)).not.toContainEqual(
      expect.objectContaining({ key: SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED }),
    )
  })

  it('rejects a present non-boolean value', () => {
    expect(() =>
      validatePersistedSettings({ [SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED]: 'true' }),
    ).toThrow(/githubStarPromptDismissed/u)
  })
})
