// @vitest-environment jsdom
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => ({
  getSettings: vi.fn(async () => DEFAULT_SETTINGS),
  getProjectPreferences: vi.fn(async () => null),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))

const { usePreferencesStore } = await import('../preferences-store')
const { applyChangedSettings } = await import('../settings-change-sync')

beforeEach(() => {
  apiMock.getSettings.mockClear()
  usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: null } })
})

describe('Settings another window changed, heard before this window’s first load', () => {
  // The change was dropped, and a write between the load's read and its end stayed unseen until the
  // next change.
  it('is read once that load has finished, and once only', async () => {
    usePreferencesStore.setState({ isLoaded: false })

    await applyChangedSettings()
    await applyChangedSettings()
    expect(apiMock.getSettings).not.toHaveBeenCalled()

    usePreferencesStore.setState({ isLoaded: true })
    await vi.waitFor(() => expect(apiMock.getSettings).toHaveBeenCalledOnce())
    usePreferencesStore.setState({ isLoaded: false })
    usePreferencesStore.setState({ isLoaded: true })
    expect(apiMock.getSettings).toHaveBeenCalledOnce()
  })
})
