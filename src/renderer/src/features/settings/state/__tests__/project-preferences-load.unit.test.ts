import { SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiMock, warn } = vi.hoisted(() => ({
  apiMock: {
    getProjectPreferences: vi.fn(),
    setProjectPreferences: vi.fn(),
    updateSettings: vi.fn(),
  },
  warn: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))
vi.mock('@/shared/lib/logger', () => ({
  createRendererLogger: () => ({ warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}))

import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '../preferences-store'

/*
 * A project whose preferences cannot be read, as one whose `.openwaggle` is a link to nothing,
 * keeps the settings it had: the project still opens, and the failure is logged, not thrown.
 */
describe("A project's preferences that cannot be read", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, selectedModel: SupportedModelId('openai/gpt-5.5') },
    })
    apiMock.getProjectPreferences.mockRejectedValue(
      new Error(
        "Error invoking remote method 'project-config:get-preferences': Error: ENOENT: no such file or directory, stat '/repo/.openwaggle'",
      ),
    )
  })

  it('keeps the model it had and logs why', async () => {
    await expect(
      usePreferencesStore.getState().loadProjectPreferences('/repo'),
    ).resolves.toBeUndefined()

    expect(usePreferencesStore.getState().settings.selectedModel).toBe('openai/gpt-5.5')
    expect(apiMock.updateSettings).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(
      'Could not read the project preferences; keeping the current settings',
      expect.objectContaining({ projectPath: '/repo' }),
    )
  })

  it("leaves the project's provider scope and shared default as they were", async () => {
    apiMock.getProjectPreferences.mockResolvedValueOnce({
      providers: { openai: true },
      sharedDefaultModel: 'openai/gpt-5.5',
    })
    await usePreferencesStore.getState().loadProjectPreferences('/repo')

    await usePreferencesStore.getState().loadProjectPreferences('/repo')

    expect(useProviderStore.getState().projectProviderOverride).toEqual({ openai: true })
    expect(useProviderStore.getState().projectSharedDefaultModel).toBe('openai/gpt-5.5')
  })

  it("never carries another project's provider scope and shared default over", async () => {
    apiMock.getProjectPreferences.mockResolvedValueOnce({
      providers: { openai: true },
      sharedDefaultModel: 'openai/gpt-5.5',
    })
    await usePreferencesStore.getState().loadProjectPreferences('/other')

    await usePreferencesStore.getState().loadProjectPreferences('/repo')

    expect(useProviderStore.getState().projectProviderOverride).toBeUndefined()
    expect(useProviderStore.getState().projectSharedDefaultModel).toBeUndefined()
  })
})

describe('A project with no preferences file', () => {
  it("clears the previous project's provider scope and shared default", async () => {
    useProviderStore.getState().setProjectProviderOverride({ openai: true })
    useProviderStore.getState().setProjectSharedDefaultModel('openai/gpt-5.5')
    apiMock.getProjectPreferences.mockResolvedValueOnce(null)

    await usePreferencesStore.getState().loadProjectPreferences('/repo')

    expect(useProviderStore.getState().projectProviderOverride).toBeUndefined()
    expect(useProviderStore.getState().projectSharedDefaultModel).toBeUndefined()
  })
})

describe("A shared default written while the open project's preferences are being read", () => {
  it("keeps the read's provider scope and the written shared default", async () => {
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, projectPath: '/repo' } })
    let resolveRead: (value: unknown) => void = () => undefined
    apiMock.getProjectPreferences.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRead = resolve
      }),
    )
    apiMock.setProjectPreferences.mockResolvedValueOnce('/repo')

    const read = usePreferencesStore.getState().loadProjectPreferences('/repo')
    await usePreferencesStore
      .getState()
      .setProjectDefaultModel('/repo', { sharedDefaultModel: 'openai/written' })
    resolveRead({ providers: { anthropic: true }, sharedDefaultModel: 'openai/before-write' })
    await read

    expect(useProviderStore.getState().projectProviderOverride).toEqual({ anthropic: true })
    expect(useProviderStore.getState().projectSharedDefaultModel).toBe('openai/written')
  })
})

describe("A project's preferences read after another project opened", () => {
  it("never replace the open project's shared default", async () => {
    let resolveStaleRead: (value: unknown) => void = () => undefined
    apiMock.getProjectPreferences
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveStaleRead = resolve
        }),
      )
      .mockResolvedValueOnce({ sharedDefaultModel: 'openai/new-project' })

    const staleRead = usePreferencesStore.getState().loadProjectPreferences('/old')
    await usePreferencesStore.getState().loadProjectPreferences('/new')
    resolveStaleRead({ sharedDefaultModel: 'anthropic/old-project' })
    await staleRead

    expect(useProviderStore.getState().projectSharedDefaultModel).toBe('openai/new-project')
  })
})

describe('Closing the project', () => {
  it('clears its provider scope and shared default, and drops a read still in flight', async () => {
    apiMock.getProjectPreferences.mockResolvedValueOnce({
      providers: { openai: true },
      sharedDefaultModel: 'openai/gpt-5.5',
    })
    await usePreferencesStore.getState().loadProjectPreferences('/repo')
    let resolveRead: (value: unknown) => void = () => undefined
    apiMock.getProjectPreferences.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRead = resolve
      }),
    )
    const inFlight = usePreferencesStore.getState().loadProjectPreferences('/repo')

    await usePreferencesStore.getState().setProjectPath(null)
    resolveRead({ providers: { anthropic: true }, sharedDefaultModel: 'anthropic/late' })
    await inFlight

    expect(useProviderStore.getState().projectProviderOverride).toBeUndefined()
    expect(useProviderStore.getState().projectSharedDefaultModel).toBeUndefined()
  })
})
