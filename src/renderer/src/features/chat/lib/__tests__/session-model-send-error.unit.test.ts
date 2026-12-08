import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { apiMock } = vi.hoisted(() => ({
  apiMock: { getSettings: vi.fn(), getProviderModels: vi.fn() },
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))

import { useProviderStore } from '@/features/providers/state'
import { sessionModelSendError } from '../session-answered-by'

const MODEL = SupportedModelId('qa-faux/qa-model')

function qaFaux(signedIn: boolean) {
  const catalog: ProviderInfo[] = [
    {
      provider: 'qa-faux',
      displayName: 'QA Faux',
      auth: {
        configured: signedIn,
        source: signedIn ? 'api-key' : 'none',
        apiKeyConfigured: signedIn,
        apiKeySource: signedIn ? 'api-key' : 'none',
        oauthConnected: false,
        supportsApiKey: true,
        supportsOAuth: false,
      },
      models: signedIn
        ? [
            {
              id: MODEL,
              modelId: 'qa-model',
              name: 'QA Model',
              provider: 'qa-faux',
              available: true,
              availableThinkingLevels: ['off'],
            },
          ]
        : [],
    },
  ]
  return catalog
}

/*
 * #603: the catalog the window loaded at startup can show a provider signed out that Pi signs in
 * a moment later. Nothing reloads it until a setting changes, so a send must read it again
 * before it refuses.
 */
describe('the model check before a send', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMock.getSettings.mockResolvedValue(DEFAULT_SETTINGS)
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: qaFaux(false),
      baseProviderModels: qaFaux(false),
      catalogHydrated: true,
    })
  })

  it('reads the catalog again before refusing, and sends once the provider is signed in', async () => {
    apiMock.getProviderModels.mockResolvedValue(qaFaux(true))

    await expect(sessionModelSendError(null, MODEL)).resolves.toBeUndefined()
    expect(apiMock.getProviderModels).toHaveBeenCalledTimes(1)
    expect(useProviderStore.getState().providerModels).toEqual(qaFaux(true))
  })

  it('refuses with the sign-in message when the fresh catalog still has it signed out', async () => {
    apiMock.getProviderModels.mockResolvedValue(qaFaux(false))

    await expect(sessionModelSendError(null, MODEL)).resolves.toEqual(
      new Error(
        'Qa Model needs a sign-in to QA Faux. Connect QA Faux in Settings > Connections, or choose another model.',
      ),
    )
  })

  it('refuses on the catalog it has when reading it again fails', async () => {
    apiMock.getProviderModels.mockRejectedValue(new Error('Session Host unavailable'))

    await expect(sessionModelSendError(null, MODEL)).resolves.toBeInstanceOf(Error)
  })

  it('does not read the catalog again for a model it can run', async () => {
    useProviderStore.setState({ providerModels: qaFaux(true), baseProviderModels: qaFaux(true) })

    await expect(sessionModelSendError(null, MODEL)).resolves.toBeUndefined()
    expect(apiMock.getProviderModels).not.toHaveBeenCalled()
  })

  it('asks for a model without reading the catalog when there is none', async () => {
    await expect(sessionModelSendError(null, undefined)).resolves.toEqual(
      new Error('Select a model before sending.'),
    )
    expect(apiMock.getProviderModels).not.toHaveBeenCalled()
  })
})
