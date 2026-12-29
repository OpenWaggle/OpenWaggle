import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { describe, expect, it } from 'vitest'
import {
  CURRENT_SETTINGS_KEYS,
  SETTINGS_KEY_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS,
  SETTINGS_KEY_WORKTREE_BRANCH_NAMING_MODE,
  SETTINGS_KEY_WORKTREE_BRANCH_PREFIX,
  SETTINGS_KEY_WORKTREES_DIRECTORY,
} from '../keys'
import { validatePersistedSettings } from '../persisted-validation'
import { collectSettingsPatchWrites } from '../persistence-plan'
import { buildNextSettingsSnapshot, buildSettingsSnapshot } from '../snapshot'

describe('worktree creation & naming settings', () => {
  it('registers all four keys with safe defaults', () => {
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_WORKTREE_BRANCH_NAMING_MODE)
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_WORKTREE_BRANCH_PREFIX)
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS)
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_WORKTREES_DIRECTORY)
    expect(DEFAULT_SETTINGS.worktreeBranchNamingMode).toBe('prefix')
    expect(DEFAULT_SETTINGS.worktreeBranchPrefix).toBe('ow')
    expect(DEFAULT_SETTINGS.worktreeBranchCustomInstructions).toBe('')
    expect(DEFAULT_SETTINGS.worktreesDirectory).toBeNull()
  })

  it('reads stored values and normalizes blank worktreesDirectory to null', () => {
    const settings = buildSettingsSnapshot({
      [SETTINGS_KEY_WORKTREE_BRANCH_NAMING_MODE]: 'custom',
      [SETTINGS_KEY_WORKTREE_BRANCH_PREFIX]: ' team ',
      [SETTINGS_KEY_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS]: ' Use feat/ prefix ',
      [SETTINGS_KEY_WORKTREES_DIRECTORY]: '   ',
    }).settings

    expect(settings.worktreeBranchNamingMode).toBe('custom')
    expect(settings.worktreeBranchPrefix).toBe('team')
    expect(settings.worktreeBranchCustomInstructions).toBe('Use feat/ prefix')
    expect(settings.worktreesDirectory).toBeNull()
  })

  it('persists only explicitly changed fields', () => {
    const patch = {
      worktreeBranchNamingMode: 'off' as const,
      worktreesDirectory: '/fast-disk/worktrees',
    }
    const next = buildNextSettingsSnapshot(DEFAULT_SETTINGS, patch)
    expect(next.worktreeBranchNamingMode).toBe('off')
    expect(next.worktreesDirectory).toBe('/fast-disk/worktrees')
    expect(collectSettingsPatchWrites(patch, next)).toEqual([
      { key: SETTINGS_KEY_WORKTREE_BRANCH_NAMING_MODE, value: 'off' },
      { key: SETTINGS_KEY_WORKTREES_DIRECTORY, value: '/fast-disk/worktrees' },
    ])
  })

  it('rejects invalid persisted branch naming modes', () => {
    expect(() =>
      validatePersistedSettings({ [SETTINGS_KEY_WORKTREE_BRANCH_NAMING_MODE]: 'invalid' }),
    ).toThrow(/worktreeBranchNamingMode/u)
  })
})
