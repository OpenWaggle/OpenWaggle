import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { electronInvokeError, HOST_STOPPING_SENTENCE } from '@/test-utils/electron-invoke-error'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getSettings: vi.fn(),
    getProviderModels: vi.fn(),
    updateSettings: vi.fn(),
  },
}))

vi.mock('@/shared/lib/ipc', () => ({ api: apiMock }))

import { useProviderStore } from '../provider-store'

const PROVIDER_MODELS: ProviderInfo[] = [
  {
    provider: 'anthropic',
    displayName: 'Anthropic',
    auth: {
      configured: true,
      source: 'api-key',
      apiKeyConfigured: true,
      apiKeySource: 'api-key',
      oauthConnected: false,
      supportsApiKey: true,
      supportsOAuth: false,
    },
    models: [
      {
        id: SupportedModelId('anthropic/claude-sonnet-4-5'),
        modelId: 'claude-sonnet-4-5',
        name: 'Claude Sonnet 4.5',
        provider: 'anthropic',
        available: true,
        availableThinkingLevels: ['off'],
      },
    ],
  },
]

describe('a provider catalog that fails to load', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    useProviderStore.setState(useProviderStore.getInitialState())
  })

  it('records the error and settles loading, so the UI does not wait forever', async () => {
    apiMock.getProviderModels.mockRejectedValue(new Error('Pi catalog unavailable'))

    await useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)

    expect(useProviderStore.getState()).toMatchObject({
      loadError: 'Pi catalog unavailable',
      catalogHydrated: true,
      isLoading: false,
      providerModels: [],
    })
    expect(apiMock.updateSettings).not.toHaveBeenCalled()
  })

  it('counts the failures in a row, and forgets them once a load succeeds', async () => {
    apiMock.getProviderModels.mockRejectedValue(electronInvokeError('providers:get-models'))
    await useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)
    await useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)

    expect(useProviderStore.getState().loadError).toBe(HOST_STOPPING_SENTENCE)
    expect(useProviderStore.getState().catalogLoadFailure?.failures).toBe(2)
    apiMock.getProviderModels.mockResolvedValue(PROVIDER_MODELS)
    await useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)

    expect(useProviderStore.getState().catalogLoadFailure).toBeNull()
  })

  it('clears the error when a later load succeeds', async () => {
    apiMock.getProviderModels.mockRejectedValueOnce(new Error('Pi catalog unavailable'))
    await useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)
    apiMock.getProviderModels.mockResolvedValueOnce(PROVIDER_MODELS)

    await useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)

    expect(useProviderStore.getState().loadError).toBeNull()
    expect(useProviderStore.getState().providerModels.map((group) => group.provider)).toEqual([
      'anthropic',
    ])
  })

  it('clears the previous error as soon as a retry starts', async () => {
    useProviderStore.setState({ loadError: 'Pi catalog unavailable', catalogHydrated: true })
    let resolveCatalog = (_models: ProviderInfo[]) => {}
    apiMock.getProviderModels.mockReturnValue(
      new Promise<ProviderInfo[]>((resolve) => {
        resolveCatalog = resolve
      }),
    )

    const load = useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)

    expect(useProviderStore.getState()).toMatchObject({ loadError: null, isLoading: true })
    resolveCatalog(PROVIDER_MODELS)
    await load
    expect(useProviderStore.getState().isLoading).toBe(false)
  })
  describe('over a list it loaded before', () => {
    beforeEach(async () => {
      // The startup catalog (`available`) of the project in DEFAULT_SETTINGS.
      apiMock.getProviderModels.mockResolvedValueOnce(PROVIDER_MODELS)
      await useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)
    })

    it('keeps the list without an error while the Session Host is stopping', async () => {
      const refusal = electronInvokeError('providers:get-models')
      apiMock.getProviderModels.mockRejectedValue(refusal)

      await useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)

      expect(useProviderStore.getState()).toMatchObject({
        loadError: null,
        isLoading: false,
        providerModels: PROVIDER_MODELS,
        // Still recorded, so the window reads the catalog again once the Host is back.
        catalogLoadFailure: { error: refusal, failures: 1 },
      })
    })

    /*
     * Review of QA round 4: opening Connections for the first time during a drain asks for every
     * provider. The held list is only the startup one, so the page must say the full list did not
     * load, and Settings must ask for it again.
     */
    it('says the full list did not load when Settings first asks for it during a drain', async () => {
      apiMock.getProviderModels.mockRejectedValue(electronInvokeError('providers:get-models'))
      apiMock.getSettings.mockResolvedValue(DEFAULT_SETTINGS)

      await useProviderStore.getState().ensureFullProviderCatalog()

      expect(apiMock.getProviderModels).toHaveBeenLastCalledWith(
        DEFAULT_SETTINGS.projectPath,
        'all',
      )
      expect(useProviderStore.getState()).toMatchObject({
        loadError: HOST_STOPPING_SENTENCE,
        // The startup list may stay in view under the error.
        providerModels: PROVIDER_MODELS,
      })
      await useProviderStore.getState().ensureFullProviderCatalog()
      expect(apiMock.getProviderModels).toHaveBeenCalledTimes(3)
    })

    it("says another project's list did not load during a drain", async () => {
      apiMock.getProviderModels.mockRejectedValue(electronInvokeError('providers:get-models'))

      await useProviderStore
        .getState()
        .loadProviderModels({ ...DEFAULT_SETTINGS, projectPath: '/tmp/other-project' })

      expect(useProviderStore.getState().loadError).toBe(HOST_STOPPING_SENTENCE)
    })

    it('says why when waiting cannot heal the failure', async () => {
      apiMock.getProviderModels.mockRejectedValue(new Error('Pi catalog unavailable'))

      await useProviderStore.getState().loadProviderModels(DEFAULT_SETTINGS)

      expect(useProviderStore.getState().loadError).toBe('Pi catalog unavailable')
    })
  })
})
