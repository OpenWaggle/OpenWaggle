import { describe, expect, it } from 'vitest'
import { catalogProvider } from '@/test-utils/first-run-fixtures'
import {
  hasRunnableEnabledModel,
  preferredConnectedProvider,
  recommendedModel,
} from '../first-run-model'

describe('recommendedModel', () => {
  it.each([
    [
      'a full-size alias over a small tier and a dated snapshot',
      ['claude-haiku-5-5', 'claude-sonnet-5-5-20260101', 'claude-opus-5', 'claude-sonnet-5-5'],
      'claude-sonnet-5-5',
    ],
    ['the newest version of a family', ['gpt-5.4', 'gpt-6.2-sol', 'gpt-6-sol'], 'gpt-6.2-sol'],
    [
      'a stable alias over a preview',
      ['gemini-3.1-pro-preview', 'gemini-pro-latest'],
      'gemini-pro-latest',
    ],
    [
      'a chat model over an embedding model',
      ['nomic-embed-text', 'qwen2.5-coder:7b'],
      'qwen2.5-coder:7b',
    ],
    ['a small tier when there is nothing else', ['gpt-5-mini'], 'gpt-5-mini'],
  ])('prefers %s', (_case, models, expected) => {
    const provider = catalogProvider({ provider: 'p', source: 'api-key', models })
    expect(recommendedModel(provider)?.modelId).toBe(expected)
  })

  it('never picks a model Pi cannot run now or a virtual router', () => {
    const provider = catalogProvider({ provider: 'p', source: 'api-key', models: ['router', 'x'] })
    const [router, other] = provider.models
    if (!router || !other) throw new Error('fixture')
    const withUnusable = {
      ...provider,
      models: [
        { ...router, virtual: true },
        { ...other, available: false },
      ],
    }
    expect(recommendedModel(withUnusable)).toBeNull()
  })
})

describe('preferredConnectedProvider', () => {
  it('picks a subscription sign-in over a saved key over a key found in the environment', () => {
    const providers = [
      catalogProvider({ provider: 'openai', source: 'environment-or-custom', models: ['gpt-6'] }),
      catalogProvider({ provider: 'google', source: 'api-key', models: ['gemini-4'] }),
      catalogProvider({ provider: 'openai-codex', source: 'oauth', models: ['gpt-6'] }),
      catalogProvider({ provider: 'anthropic', models: ['claude-sonnet-5'] }),
    ]
    expect(preferredConnectedProvider(providers)?.provider).toBe('openai-codex')
    expect(preferredConnectedProvider(providers.slice(0, 2))?.provider).toBe('google')
    expect(preferredConnectedProvider(providers.slice(3))).toBeNull()
  })
})

describe('hasRunnableEnabledModel', () => {
  it('needs an enabled model that Pi reports available', () => {
    const providers = [
      catalogProvider({ provider: 'anthropic', source: 'api-key', models: ['claude-sonnet-5'] }),
      catalogProvider({ provider: 'openai', models: ['gpt-6'] }),
    ]
    expect(hasRunnableEnabledModel(providers, ['anthropic/claude-sonnet-5'])).toBe(true)
    expect(hasRunnableEnabledModel(providers, ['openai/gpt-6'])).toBe(false)
    expect(hasRunnableEnabledModel(providers, [])).toBe(false)
  })
})
