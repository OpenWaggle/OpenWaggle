import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { projectDefaultModel } from '../project-model-selection'
import { useProviderStore } from '../provider-store'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getProviderModels: vi.fn(),
    updateSettings: vi.fn(),
  },
}))

vi.mock('@/shared/lib/ipc', () => ({
  api: apiMock,
}))

function openAiProviderModels() {
  return [
    {
      provider: 'openai',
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
      models: [
        {
          id: SupportedModelId('openai/gpt-4.1-mini'),
          modelId: 'gpt-4.1-mini',
          name: 'GPT 4.1 Mini',
          provider: 'openai',
          available: true,
          availableThinkingLevels: ['off'],
        },
      ],
    },
  ] satisfies ProviderInfo[]
}

function ollamaProviderModels() {
  return [
    {
      provider: 'ollama',
      displayName: 'Ollama',
      auth: {
        configured: true,
        source: 'environment-or-custom',
        apiKeyConfigured: true,
        apiKeySource: 'environment-or-custom',
        oauthConnected: false,
        supportsApiKey: true,
        supportsOAuth: false,
      },
      models: [
        {
          id: SupportedModelId('ollama/llama3.2:latest'),
          modelId: 'llama3.2:latest',
          name: 'Llama 3.2',
          provider: 'ollama',
          available: true,
          availableThinkingLevels: ['off'],
        },
      ],
    },
  ] satisfies ProviderInfo[]
}

describe('default models in the provider store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useProviderStore.setState({
      providerModels: [],
      projectProviderOverride: undefined,
    })
  })

  // ADR 0074: a catalog load used to store a replacement over the deliberate default.
  it('loads the catalog without rewriting the Default model its project refuses', async () => {
    apiMock.getProviderModels.mockResolvedValue([
      ...openAiProviderModels(),
      ...ollamaProviderModels(),
    ])

    await useProviderStore.getState().loadProviderModels({
      ...DEFAULT_SETTINGS,
      projectPath: '/projects/personal/repo',
      selectedModel: SupportedModelId('openai/gpt-4.1-mini'),
      providerRestrictions: { openai: false },
    })

    expect(useProviderStore.getState().providerModels).toHaveLength(2)
    expect(apiMock.updateSettings).not.toHaveBeenCalled()
  })

  it('shows the first allowed enabled model when the project refuses every default', () => {
    const resolution = projectDefaultModel({
      providerModels: [...openAiProviderModels(), ...ollamaProviderModels()],
      settings: {
        ...DEFAULT_SETTINGS,
        selectedModel: SupportedModelId('openai/gpt-4.1-mini'),
        enabledModels: [
          SupportedModelId('openai/gpt-4.1-mini'),
          SupportedModelId('ollama/llama3.2:latest'),
        ],
      },
      projectPath: '/projects/personal/repo',
      projectProviderOverride: { only: ['ollama'] },
    })

    expect(resolution).toMatchObject({ modelId: 'ollama/llama3.2:latest', layer: null })
    expect(resolution.skipped[0]).toEqual({
      layer: 'app',
      modelId: 'openai/gpt-4.1-mini',
      reason: 'refused',
    })
  })

  it('skips no default as unavailable before the catalog has loaded', () => {
    const resolution = projectDefaultModel({
      providerModels: [],
      settings: { ...DEFAULT_SETTINGS, selectedModelsByProject: { '/repo': 'openai/personal' } },
      projectPath: '/repo',
    })

    expect(resolution).toMatchObject({ modelId: 'openai/personal', layer: 'personal', skipped: [] })
  })

  it('finds the personal default stored under the canonical path of an alias', () => {
    const resolution = projectDefaultModel({
      providerModels: [],
      settings: {
        ...DEFAULT_SETTINGS,
        selectedModelsByProject: { '/real/repo': 'openai/personal' },
        projectPathAliases: { '/link/repo': '/real/repo' },
      },
      projectPath: '/link/repo',
    })

    expect(resolution).toMatchObject({ modelId: 'openai/personal', layer: 'personal' })
  })
})
