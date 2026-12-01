import { SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { DEFAULT_SHORTCUT_BINDINGS } from '@shared/types/shortcuts'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getSettings: vi.fn(),
    getProviderModels: vi.fn(),
    updateSettings: vi.fn(),
    setProviderApiKey: vi.fn(),
    setEnabledModels: vi.fn(),
    testApiKey: vi.fn(),
    getProjectPreferences: vi.fn(),
    setProjectPreferences: vi.fn(),
    removeProjectModel: vi.fn(),
  },
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: apiMock,
}))

import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '../preferences-store'
import { awaitPendingProjectPreferenceWrites } from '../project-preference-writes'

describe('preferences-store selection integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMock.getSettings.mockResolvedValue(DEFAULT_SETTINGS)
    apiMock.getProviderModels.mockResolvedValue([])
    apiMock.setProviderApiKey.mockResolvedValue(undefined)
    apiMock.setEnabledModels.mockResolvedValue(undefined)
    apiMock.updateSettings.mockResolvedValue({ ok: true })
    apiMock.setProjectPreferences.mockResolvedValue('/repo/b')
    apiMock.removeProjectModel.mockResolvedValue('/repo/b')
    usePreferencesStore.setState({
      settings: DEFAULT_SETTINGS,
      persistedAppearancePreferences: DEFAULT_SETTINGS.appearancePreferences,
      isLoaded: false,
      loadError: null,
    })
  })

  it('does not expose a newly opened project when the Host rejects persistence', async () => {
    apiMock.updateSettings.mockResolvedValueOnce({ ok: false, error: 'Host rejected project' })

    await expect(usePreferencesStore.getState().pushRecentProject('/repo/new')).rejects.toThrow(
      'Host rejected project',
    )
    expect(usePreferencesStore.getState().settings.recentProjects).not.toContain('/repo/new')
  })

  it('tracks recent projects in first-added order with dedupe and max size', async () => {
    const entries = [
      '/tmp/repo-1',
      '/tmp/repo-2',
      '/tmp/repo-3',
      '/tmp/repo-4',
      '/tmp/repo-5',
      '/tmp/repo-6',
      '/tmp/repo-7',
      '/tmp/repo-8',
      '/tmp/repo-9',
      '/tmp/repo-10',
      '/tmp/repo-11',
    ]

    for (const path of entries) {
      await usePreferencesStore.getState().setProjectPath(path)
    }
    await usePreferencesStore.getState().setProjectPath('/tmp/repo-9')

    const recentProjects = usePreferencesStore.getState().settings.recentProjects
    expect(recentProjects).toEqual([
      '/tmp/repo-2',
      '/tmp/repo-3',
      '/tmp/repo-4',
      '/tmp/repo-5',
      '/tmp/repo-6',
      '/tmp/repo-7',
      '/tmp/repo-8',
      '/tmp/repo-9',
      '/tmp/repo-10',
      '/tmp/repo-11',
    ])
    expect(recentProjects).toHaveLength(10)
  })

  it('toggles favorite models and persists deduped order', async () => {
    await usePreferencesStore
      .getState()
      .toggleFavoriteModel(SupportedModelId('openai/gpt-4.1-mini'))
    await usePreferencesStore
      .getState()
      .toggleFavoriteModel(SupportedModelId('anthropic/claude-sonnet-4-5'))
    await usePreferencesStore
      .getState()
      .toggleFavoriteModel(SupportedModelId('openai/gpt-4.1-mini'))

    expect(apiMock.updateSettings).toHaveBeenNthCalledWith(1, {
      favoriteModels: ['openai/gpt-4.1-mini'],
    })
    expect(apiMock.updateSettings).toHaveBeenNthCalledWith(2, {
      favoriteModels: ['anthropic/claude-sonnet-4-5', 'openai/gpt-4.1-mini'],
    })
    expect(apiMock.updateSettings).toHaveBeenNthCalledWith(3, {
      favoriteModels: ['anthropic/claude-sonnet-4-5'],
    })

    expect(usePreferencesStore.getState().settings.favoriteModels).toEqual([
      'anthropic/claude-sonnet-4-5',
    ])
  })

  // ADR 0073: the app-wide pick used to be copied into the open project's stored model.
  it('sets the app-wide Default model without writing any project default', async () => {
    usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, projectPath: '/repo/b' },
    }))

    await usePreferencesStore.getState().setSelectedModel(SupportedModelId('openai/gpt-4.1-mini'))
    await awaitPendingProjectPreferenceWrites('/repo/b')

    expect(apiMock.updateSettings).toHaveBeenCalledWith({ selectedModel: 'openai/gpt-4.1-mini' })
    expect(apiMock.setProjectPreferences).not.toHaveBeenCalled()
    expect(usePreferencesStore.getState().settings.selectedModel).toBe('openai/gpt-4.1-mini')
  })

  // ADR 0073: opening a project used to copy its remembered model over the app-wide one.
  it("opens a project without changing the app-wide Default model, keeping its file's defaults", async () => {
    usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, selectedModel: SupportedModelId('openai/app-wide') },
    }))
    apiMock.getProjectPreferences.mockResolvedValue({
      personalDefaultModel: 'anthropic/personal',
      sharedDefaultModel: 'google/shared',
      providers: { openai: false },
    })

    await usePreferencesStore.getState().loadProjectPreferences('/repo/b')

    expect(usePreferencesStore.getState().settings.selectedModel).toBe('openai/app-wide')
    expect(apiMock.updateSettings).not.toHaveBeenCalled()
    expect(useProviderStore.getState()).toMatchObject({
      projectSharedDefaultModel: 'google/shared',
      projectProviderOverride: { openai: false },
    })
  })

  it('leaves the app-wide Default model when its model is no longer enabled', async () => {
    usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, selectedModel: SupportedModelId('openai/app-wide') },
    }))

    await usePreferencesStore.getState().setEnabledModels(['anthropic/other'])

    expect(apiMock.setEnabledModels).toHaveBeenCalledWith(['anthropic/other'])
    expect(apiMock.updateSettings).not.toHaveBeenCalled()
    expect(usePreferencesStore.getState().settings).toMatchObject({
      selectedModel: 'openai/app-wide',
      enabledModels: ['anthropic/other'],
    })
  })

  it('writes a personal project default through the backend, then removes it with the project', async () => {
    apiMock.getSettings.mockResolvedValue({
      ...DEFAULT_SETTINGS,
      selectedModelsByProject: { '/repo/b': 'openai/gpt-4.1-mini' },
    })

    await usePreferencesStore
      .getState()
      .setProjectDefaultModel('/repo/b-alias', { personalDefaultModel: 'openai/gpt-4.1-mini' })

    expect(apiMock.setProjectPreferences).toHaveBeenCalledWith('/repo/b-alias', {
      personalDefaultModel: 'openai/gpt-4.1-mini',
    })
    // The renderer never submits the model map wholesale; it mirrors what the backend stored.
    expect(apiMock.updateSettings).not.toHaveBeenCalledWith(
      expect.objectContaining({ selectedModelsByProject: expect.anything() }),
    )
    expect(usePreferencesStore.getState().settings.selectedModelsByProject).toEqual({
      '/repo/b': 'openai/gpt-4.1-mini',
    })

    // The removal reads the reference fields from the Host; the canonical reference is persisted.
    apiMock.getSettings.mockResolvedValue({
      ...DEFAULT_SETTINGS,
      projectPath: '/repo/b',
      recentProjects: ['/repo/b-alias'],
    })
    await usePreferencesStore.getState().removeProjectReferences('/repo/b-alias')

    // The canonical reference survives the alias removal, so the backend keeps the shared entry.
    expect(apiMock.removeProjectModel).toHaveBeenCalledWith('/repo/b-alias', ['/repo/b'])
  })

  it('keeps shortcut state unchanged when main rejects a duplicate binding', async () => {
    const shortcutBindings = {
      ...DEFAULT_SHORTCUT_BINDINGS,
      'diff.toggle': null,
      'sidebar.toggle': { key: 'D', mod: true },
      'terminal.toggle': { key: 'T', mod: true, shift: true },
    }
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, shortcutBindings },
    })
    apiMock.updateSettings.mockResolvedValue({
      ok: false,
      error: 'Shortcut Mod+D is already assigned to sidebar.toggle.',
    })

    await expect(
      usePreferencesStore
        .getState()
        .setShortcutBinding('diff.toggle', DEFAULT_SHORTCUT_BINDINGS['diff.toggle']),
    ).rejects.toThrow('already assigned')

    expect(usePreferencesStore.getState().settings.shortcutBindings).toEqual(shortcutBindings)
    expect(apiMock.getSettings).not.toHaveBeenCalled()
  })

  it('uses the persisted shortcut snapshot after main sanitizes an accepted binding', async () => {
    const persistedSettings = {
      ...DEFAULT_SETTINGS,
      shortcutBindings: {
        ...DEFAULT_SHORTCUT_BINDINGS,
        'terminal.toggle': { key: 'j', mod: true },
      },
    }
    apiMock.updateSettings.mockResolvedValue({ ok: true })
    apiMock.getSettings.mockResolvedValue(persistedSettings)

    await usePreferencesStore
      .getState()
      .setShortcutBinding('terminal.toggle', { key: '  j  ', mod: true })

    expect(apiMock.getSettings).toHaveBeenCalledOnce()
    expect(usePreferencesStore.getState().settings).toEqual(persistedSettings)
  })
})
