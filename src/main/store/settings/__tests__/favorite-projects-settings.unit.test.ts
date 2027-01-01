import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { describe, expect, it } from 'vitest'
import { CURRENT_SETTINGS_KEYS, SETTINGS_KEY_FAVORITE_PROJECTS } from '../keys'
import { collectSettingsPatchWrites } from '../persistence-plan'
import { buildNextSettingsSnapshot, buildSettingsSnapshot } from '../snapshot'

describe('favorite projects settings', () => {
  it('is a current persisted key that defaults to no favorites', () => {
    expect(CURRENT_SETTINGS_KEYS).toContain(SETTINGS_KEY_FAVORITE_PROJECTS)
    expect(buildSettingsSnapshot({}).settings.favoriteProjects).toEqual([])
  })

  it.each([
    ['a saved list, trimmed and without repeats', ['/a', ' /b ', '/a', ''], ['/a', '/b']],
    ['a value that is not a list of paths', ['/a', 3], []],
    ['a value that is not a list', '/a', []],
  ])('reads %s', (_case, stored, expected) => {
    const settings = buildSettingsSnapshot({ [SETTINGS_KEY_FAVORITE_PROJECTS]: stored }).settings

    expect(settings.favoriteProjects).toEqual(expected)
  })

  it('persists an explicit change in its starred order, and nothing for other patches', () => {
    const next = buildNextSettingsSnapshot(DEFAULT_SETTINGS, {
      favoriteProjects: ['/b', '/a', '/b'],
    })

    expect(next.favoriteProjects).toEqual(['/b', '/a'])
    expect(collectSettingsPatchWrites({ favoriteProjects: ['/b', '/a'] }, next)).toEqual([
      { key: SETTINGS_KEY_FAVORITE_PROJECTS, value: ['/b', '/a'] },
    ])
    const untouched = buildNextSettingsSnapshot(next, { diffWrapLines: true })
    expect(untouched.favoriteProjects).toEqual(['/b', '/a'])
    expect(collectSettingsPatchWrites({ diffWrapLines: true }, untouched)).not.toContainEqual(
      expect.objectContaining({ key: SETTINGS_KEY_FAVORITE_PROJECTS }),
    )
  })
})
