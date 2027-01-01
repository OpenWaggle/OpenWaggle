import { MAX_FAVORITE_PROJECTS } from '@shared/constants/resource-limits'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiMock } = vi.hoisted(() => ({
  apiMock: { getSettings: vi.fn(), updateSettings: vi.fn() },
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: apiMock,
}))

import { usePreferencesStore } from '../preferences-store'

describe('toggleFavoriteProject', () => {
  beforeEach(() => {
    // A stand-in Host: it answers with what the last successful write stored.
    let stored: readonly string[] = []
    apiMock.getSettings
      .mockReset()
      .mockImplementation(() => Promise.resolve({ ...DEFAULT_SETTINGS, favoriteProjects: stored }))
    apiMock.updateSettings
      .mockReset()
      .mockImplementation((patch: { favoriteProjects: readonly string[] }) => {
        stored = patch.favoriteProjects
        return Promise.resolve({ ok: true })
      })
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
    apiMock.updateSettings.mockImplementationOnce(() =>
      Promise.resolve({ ok: false, error: 'disk full' }),
    )

    await expect(toggleFavoriteProject('/work/b')).rejects.toThrow('disk full')
    await toggleFavoriteProject('/work/a')

    expect(usePreferencesStore.getState().settings.favoriteProjects).toEqual([])
  })

  // Regression: a toggle wrote back this window's stale copy over a removal (PR #825 review).
  it('starts from the Host list, so a favorite removed meanwhile stays removed', async () => {
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, favoriteProjects: ['/removed'] },
    })

    await usePreferencesStore.getState().toggleFavoriteProject('/work/a')

    expect(apiMock.updateSettings).toHaveBeenLastCalledWith({ favoriteProjects: ['/work/a'] })
  })

  it('shows what the Host kept, and says so, when it drops a star past its cap', async () => {
    const full = Array.from({ length: MAX_FAVORITE_PROJECTS }, (_, index) => `/p${String(index)}`)
    apiMock.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, favoriteProjects: full })

    await expect(usePreferencesStore.getState().toggleFavoriteProject('/work/a')).rejects.toThrow(
      `You can star up to ${String(MAX_FAVORITE_PROJECTS)} projects.`,
    )

    expect(apiMock.updateSettings).toHaveBeenLastCalledWith({
      favoriteProjects: [...full, '/work/a'],
    })
    expect(usePreferencesStore.getState().settings.favoriteProjects).toEqual(full)
  })

  it('shows what the Host kept, without the cap message, when it drops a star for another reason', async () => {
    apiMock.getSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, favoriteProjects: ['/full'] })

    await usePreferencesStore.getState().toggleFavoriteProject('relative')

    expect(usePreferencesStore.getState().settings.favoriteProjects).toEqual(['/full'])
  })
})
