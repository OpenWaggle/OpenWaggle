import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { describe, expect, it } from 'vitest'
import { CURRENT_SETTINGS_KEYS, SETTINGS_KEY_FAST_WORKTREE_CHECKOUT } from '../keys'
import { validatePersistedSettings } from '../persisted-validation'
import { collectSettingsPatchWrites } from '../persistence-plan'
import { buildNextSettingsSnapshot, buildSettingsSnapshot } from '../snapshot'

describe('fastWorktreeCheckout settings', () => {
  it('is a current persisted key that defaults to true', () => {
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_FAST_WORKTREE_CHECKOUT)
    expect(DEFAULT_SETTINGS.fastWorktreeCheckout).toBe(true)
    expect(buildSettingsSnapshot({}).settings.fastWorktreeCheckout).toBe(true)
  })

  it('reads a saved opt-out', () => {
    const settings = buildSettingsSnapshot({
      [SETTINGS_KEY_FAST_WORKTREE_CHECKOUT]: false,
    }).settings

    expect(settings.fastWorktreeCheckout).toBe(false)
  })

  it('persists an explicit change and nothing else', () => {
    const next = buildNextSettingsSnapshot(DEFAULT_SETTINGS, { fastWorktreeCheckout: false })

    expect(next.fastWorktreeCheckout).toBe(false)
    expect(collectSettingsPatchWrites({ fastWorktreeCheckout: false }, next)).toEqual([
      { key: SETTINGS_KEY_FAST_WORKTREE_CHECKOUT, value: false },
    ])
  })

  it('rejects a present non-boolean value instead of silently overriding it', () => {
    expect(() =>
      validatePersistedSettings({ [SETTINGS_KEY_FAST_WORKTREE_CHECKOUT]: 'false' }),
    ).toThrow(/fastWorktreeCheckout/u)
  })
})
