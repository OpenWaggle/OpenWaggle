import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiMock, role } = vi.hoisted(() => ({
  apiMock: {
    getProjectPreferences: vi.fn(async () => ({})),
    updateSettings: vi.fn(async () => undefined),
    listProviderModels: vi.fn(async () => []),
  },
  role: { popOut: true },
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))
vi.mock('@/shared/lib/window-role', () => ({ isPopOutWindow: () => role.popOut }))

const { usePreferencesStore } = await import('../preferences-store')

beforeEach(() => {
  vi.clearAllMocks()
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, projectPath: '/main', recentProjects: ['/main'] },
  })
})

// Design, "State shared between windows": the main window is the one writer of the open project.
describe('setProjectPath in a Session pop-out', () => {
  it('follows the Session’s project in its own copy, and never saves it', async () => {
    role.popOut = true
    await usePreferencesStore.getState().setProjectPath('/popped-out-project')

    expect(apiMock.updateSettings).not.toHaveBeenCalled()
    expect(usePreferencesStore.getState().settings.projectPath).toBe('/popped-out-project')
    expect(usePreferencesStore.getState().settings.recentProjects).toEqual(['/main'])
    expect(apiMock.getProjectPreferences).toHaveBeenCalledWith('/popped-out-project')
  })

  it('saves the open project and recent projects in the main window', async () => {
    role.popOut = false
    await usePreferencesStore.getState().setProjectPath('/other')

    expect(apiMock.updateSettings).toHaveBeenCalledExactlyOnceWith({
      projectPath: '/other',
      recentProjects: ['/main', '/other'],
    })
  })
})
