import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { describe, expect, it } from 'vitest'
import { CURRENT_SETTINGS_KEYS, SETTINGS_KEY_NEW_WORKTREES_START_FROM_ORIGIN } from '../keys'
import { validatePersistedSettings } from '../persisted-validation'
import { collectSettingsPatchWrites } from '../persistence-plan'
import { buildNextSettingsSnapshot, buildSettingsSnapshot } from '../snapshot'

describe('newWorktreesStartFromOrigin settings', () => {
  it('is a current persisted key that defaults to true', () => {
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_NEW_WORKTREES_START_FROM_ORIGIN)
    expect(DEFAULT_SETTINGS.newWorktreesStartFromOrigin).toBe(true)
    expect(buildSettingsSnapshot({}).settings.newWorktreesStartFromOrigin).toBe(true)
  })

  it('reads a saved opt-out', () => {
    const settings = buildSettingsSnapshot({
      [SETTINGS_KEY_NEW_WORKTREES_START_FROM_ORIGIN]: false,
    }).settings

    expect(settings.newWorktreesStartFromOrigin).toBe(false)
  })

  it('persists an explicit change and nothing else', () => {
    const next = buildNextSettingsSnapshot(DEFAULT_SETTINGS, { newWorktreesStartFromOrigin: false })

    expect(next.newWorktreesStartFromOrigin).toBe(false)
    expect(collectSettingsPatchWrites({ newWorktreesStartFromOrigin: false }, next)).toEqual([
      { key: SETTINGS_KEY_NEW_WORKTREES_START_FROM_ORIGIN, value: false },
    ])
  })

  it('keeps the current value when a patch does not touch it', () => {
    const current = { ...DEFAULT_SETTINGS, newWorktreesStartFromOrigin: false }
    const next = buildNextSettingsSnapshot(current, { diffWrapLines: true })

    expect(next.newWorktreesStartFromOrigin).toBe(false)
    expect(collectSettingsPatchWrites({ diffWrapLines: true }, next)).not.toContainEqual(
      expect.objectContaining({ key: SETTINGS_KEY_NEW_WORKTREES_START_FROM_ORIGIN }),
    )
  })

  it('rejects a present non-boolean value instead of silently overriding it', () => {
    expect(() =>
      validatePersistedSettings({ [SETTINGS_KEY_NEW_WORKTREES_START_FROM_ORIGIN]: 'false' }),
    ).toThrow(/newWorktreesStartFromOrigin/u)
  })
})
