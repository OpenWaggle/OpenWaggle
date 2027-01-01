import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiMock } = vi.hoisted(() => ({
  apiMock: { updateSettings: vi.fn() },
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: apiMock,
}))

import { usePreferencesStore } from '../preferences-store'

describe('toggleFavoriteProject', () => {
  beforeEach(() => {
    apiMock.updateSettings.mockReset().mockResolvedValue({ ok: true })
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, favoriteProjects: [] } })
  })

  // Regression: two quick stars both started from the same list, and the second dropped the first.
  it('keeps both of two toggles made before either write answers', async () => {
    const { toggleFavoriteProject } = usePreferencesStore.getState()

    await Promise.all([toggleFavoriteProject('/work/a'), toggleFavoriteProject('/work/b')])

    expect(apiMock.updateSettings.mock.calls).toEqual([
      [{ favoriteProjects: ['/work/a'] }],
      [{ favoriteProjects: ['/work/a', '/work/b'] }],
    ])
    expect(usePreferencesStore.getState().settings.favoriteProjects).toEqual(['/work/a', '/work/b'])
  })

  it('unstars a favorite, and a failed write leaves the list and later toggles working', async () => {
    const { toggleFavoriteProject } = usePreferencesStore.getState()
    await toggleFavoriteProject('/work/a')
    apiMock.updateSettings.mockResolvedValueOnce({ ok: false, error: 'disk full' })

    await expect(toggleFavoriteProject('/work/b')).rejects.toThrow('disk full')
    await toggleFavoriteProject('/work/a')

    expect(usePreferencesStore.getState().settings.favoriteProjects).toEqual([])
  })
})
