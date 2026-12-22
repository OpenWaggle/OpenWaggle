import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ProviderCapabilities,
  type ProviderModelCapabilities,
  ProviderService,
} from '../../ports/provider-service'

const { typedHandleMock, getAllMock, getMock } = vi.hoisted(() => ({
  typedHandleMock: vi.fn(),
  getAllMock: vi.fn(),
  getMock: vi.fn(),
}))

vi.mock('../typed-ipc', async () => {
  const { withLegacyHostOperation } = await import('./legacy-host-operations')
  return {
    hostHandle: withLegacyHostOperation(typedHandleMock),
    typedHandle: typedHandleMock,
  }
})

function makeModel(id: string, overrides?: Partial<ProviderModelCapabilities>) {
  return {
    id: `openai/${id}`,
    modelId: id,
    available: true,
    reasoning: false,
    availableThinkingLevels: ['off'],
    input: ['text'],
    contextWindow: 1_000_000,
    maxTokens: 32_768,
    ...overrides,
  } satisfies ProviderModelCapabilities
}

const fallbackProvider: ProviderCapabilities = {
  id: 'openai',
  displayName: 'OpenAI',

  auth: {
    configured: true,
    source: 'api-key',
    apiKeyConfigured: true,
    apiKeySource: 'api-key',
    oauthConnected: false,
    supportsApiKey: true,
    supportsOAuth: true,
  },
  models: [makeModel('gpt-4.1-mini')],
  testModel: 'gpt-4.1-mini',
}

const TestProviderServiceLayer = Layer.succeed(ProviderService, {
  get: (providerId) => Effect.sync(() => getMock(providerId)),
  getAll: () => Effect.sync(() => getAllMock()),
  getProviderForModel: () => Effect.succeed(fallbackProvider),
  isKnownModel: () => Effect.succeed(true),
})

import { registerProvidersHandlers } from '../providers-handler'

function registeredHandler(name: string) {
  const call = typedHandleMock.mock.calls.find(
    (candidate: readonly unknown[]) => candidate[0] === name && typeof candidate[1] === 'function',
  )
  const handler = call?.[1]
  if (typeof handler !== 'function') {
    return undefined
  }
  return (...args: unknown[]) =>
    Effect.runPromise(Effect.provide(handler(...args), TestProviderServiceLayer))
}

describe('registerProvidersHandlers', () => {
  beforeEach(() => {
    typedHandleMock.mockReset()
    getAllMock.mockReset()
    getMock.mockReset()
  })

  it('registers providers:get-models and returns mapped display info', async () => {
    getAllMock.mockReturnValue([
      {
        id: 'openai',
        displayName: 'OpenAI',
        apiKeyManagementUrl: 'https://platform.openai.com/api-keys',

        auth: {
          configured: true,
          source: 'api-key',
          apiKeyConfigured: true,
          apiKeySource: 'api-key',
          oauthConnected: false,
          supportsApiKey: true,
          supportsOAuth: true,
        },
        models: [
          makeModel('gpt-4.1-mini', {
            input: ['text', 'image'],
            inputLimits: {
              maxRequestBytes: 20_971_520,
              images: { maxPerMessage: 20 },
            },
          }),
        ],
      },
    ])

    registerProvidersHandlers()
    const handler = registeredHandler('providers:get-models')

    expect(handler).toBeDefined()
    const result = await handler?.()
    expect(result).toEqual([
      {
        provider: 'openai',
        displayName: 'OpenAI',
        apiKeyManagementUrl: 'https://platform.openai.com/api-keys',

        auth: {
          configured: true,
          source: 'api-key',
          apiKeyConfigured: true,
          apiKeySource: 'api-key',
          oauthConnected: false,
          supportsApiKey: true,
          supportsOAuth: true,
        },
        models: [
          {
            id: 'openai/gpt-4.1-mini',
            modelId: 'gpt-4.1-mini',
            name: 'GPT 4.1 Mini',
            provider: 'openai',
            available: true,
            availableThinkingLevels: ['off'],
            input: ['text', 'image'],
            inputLimits: {
              maxRequestBytes: 20_971_520,
              images: { maxPerMessage: 20 },
            },
            contextWindow: 1_000_000,
          },
        ],
      },
    ])
  })

  it('keeps every provider but only runnable models in the available scope', async () => {
    getAllMock.mockReturnValue([
      {
        ...fallbackProvider,
        models: [makeModel('gpt-4.1-mini'), { ...makeModel('gpt-5'), available: false }],
      },
      {
        ...fallbackProvider,
        id: 'anthropic',
        displayName: 'Anthropic',
        auth: { ...fallbackProvider.auth, configured: false, apiKeyConfigured: false },
        models: [{ ...makeModel('claude-opus'), available: false }],
      },
    ])

    registerProvidersHandlers()
    const handler = registeredHandler('providers:get-models')
    const available = await handler?.({}, null, 'available')
    const all = await handler?.({}, null, 'all')

    expect(available).toMatchObject([
      { provider: 'openai', models: [{ id: 'openai/gpt-4.1-mini' }] },
      { provider: 'anthropic', models: [] },
    ])
    expect(all).toMatchObject([
      { provider: 'openai', models: [{ id: 'openai/gpt-4.1-mini' }, { id: 'openai/gpt-5' }] },
      { provider: 'anthropic', models: [{ id: 'openai/claude-opus' }] },
    ])
  })

  it('refuses an unknown catalog scope', async () => {
    getAllMock.mockReturnValue([fallbackProvider])

    registerProvidersHandlers()
    const handler = registeredHandler('providers:get-models')

    await expect(handler?.({}, null, 'everything')).rejects.toThrow(
      'Provider catalog scope must be one of available, all.',
    )
  })
})
