import { describe, expect, it } from 'vitest'
import {
  catalogProvider,
  PI_ANTHROPIC_MODEL_IDS,
  PI_XAI_MODEL_IDS,
} from '@/test-utils/first-run-fixtures'
import {
  automaticModels,
  FIRST_RUN_SMALL_CATALOG_SIZE,
  hasRunnableEnabledModel,
  piDefaultModel,
  preferredConnectedProvider,
  startingModels,
} from '../first-run-model'
import { FIRST_RUN_HOST } from '../first-run-host'
import {
  modelsPageStartingModels,
  providersWithoutModels,
  shownDefaultModel,
} from '../first-run-models-page'

/** The rule the first load hands the dialog, as FirstRunOnboarding does. */
const { rule } = FIRST_RUN_HOST

const anthropic = catalogProvider({
  provider: 'anthropic',
  source: 'oauth',
  models: PI_ANTHROPIC_MODEL_IDS,
  defaultModelId: 'claude-opus-5-5',
})
const envOpenai = catalogProvider({
  provider: 'openai',
  source: 'environment-or-custom',
  models: ['gpt-5.4', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.2-sol', 'gpt-6.2-astra', 'o3-pro'],
  defaultModelId: 'gpt-6.2-sol',
})
const xai = catalogProvider({ provider: 'xai', source: 'api-key', models: PI_XAI_MODEL_IDS })
const bigWithoutDefault = catalogProvider({
  provider: 'acme',
  source: 'api-key',
  models: ['a-1', 'a-2', 'a-3', 'a-4', 'a-5', 'a-6'],
})

describe('startingModels', () => {
  it("starts a big catalog on Pi's default only, with Pi 1.7.0's real Anthropic ids", () => {
    expect(startingModels(anthropic).map((model) => model.id)).toEqual([
      'anthropic/claude-opus-5-5',
    ])
  })

  it(`starts a catalog of ${FIRST_RUN_SMALL_CATALOG_SIZE} models or fewer whole`, () => {
    expect(startingModels(xai).map((model) => model.modelId)).toEqual(PI_XAI_MODEL_IDS)
  })

  it('starts a big catalog with no Pi default on nothing, for the person to pick', () => {
    expect(startingModels(bigWithoutDefault)).toEqual([])
  })

  it('never starts on a model Pi cannot run now or a virtual router', () => {
    const [router, ...rest] = anthropic.models
    if (!router) throw new Error('fixture')
    const withRouterDefault = {
      ...anthropic,
      defaultModelId: router.modelId,
      models: [{ ...router, virtual: true }, ...rest],
    }
    expect(startingModels(withRouterDefault)).toEqual([])
    expect(piDefaultModel({ ...anthropic, models: [] })).toBeNull()
  })
})

describe('automaticModels', () => {
  it('turns on the starting models of the provider the person most likely meant', () => {
    expect(automaticModels([envOpenai, anthropic], [], [])).toEqual({
      provider: 'anthropic',
      modelIds: ['anthropic/claude-opus-5-5'],
    })
  })

  it('does nothing while an enabled model can run', () => {
    expect(automaticModels([anthropic], ['anthropic/claude-sonnet-5-5'], [])).toBeNull()
  })

  it('never turns a provider on twice, so models the person turned off stay off', () => {
    expect(automaticModels([anthropic, envOpenai], [], ['anthropic'])).toEqual({
      provider: 'openai',
      modelIds: ['openai/gpt-6.2-sol'],
    })
    expect(automaticModels([anthropic], [], ['anthropic'])).toBeNull()
  })

  it('skips a provider with nothing to start on', () => {
    expect(automaticModels([bigWithoutDefault, xai], [], [])?.provider).toBe('xai')
  })
})

describe('modelsPageStartingModels', () => {
  it('starts every connected provider that has no enabled model and was not done', () => {
    expect(
      modelsPageStartingModels(rule, [anthropic, envOpenai, xai], ['openai/gpt-6-sol'], ['xai']),
    ).toEqual([{ provider: 'anthropic', modelIds: ['anthropic/claude-opus-5-5'] }])
  })
})

describe('shownDefaultModel', () => {
  it('shows the saved default when it is on and can run', () => {
    const enabled = ['openai/gpt-6.2-sol', 'anthropic/claude-opus-5-5']
    expect(shownDefaultModel(rule, [envOpenai, anthropic], enabled, 'openai/gpt-6.2-sol')?.id).toBe(
      'openai/gpt-6.2-sol',
    )
  })

  it('otherwise prefers a sign-in over a key found on the machine, whatever was on first', () => {
    const enabled = ['openai/gpt-6.2-sol', 'anthropic/claude-opus-5-5']
    expect(shownDefaultModel(rule, [envOpenai, anthropic], enabled, '')?.id).toBe(
      'anthropic/claude-opus-5-5',
    )
    expect(shownDefaultModel(rule, [envOpenai, anthropic], enabled, 'google/gone')?.id).toBe(
      'anthropic/claude-opus-5-5',
    )
    expect(shownDefaultModel(rule, [envOpenai, anthropic], [], '')).toBeNull()
  })
})

describe('providersWithoutModels', () => {
  it('lists connected providers with no enabled model', () => {
    expect(
      providersWithoutModels(rule, [anthropic, envOpenai], ['openai/gpt-6.2-sol']).map(
        (provider) => provider.provider,
      ),
    ).toEqual(['anthropic'])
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

  it("never reorders the provider store's own list", () => {
    const providers = [
      catalogProvider({ provider: 'openai', source: 'environment-or-custom', models: ['gpt-6'] }),
      catalogProvider({ provider: 'openai-codex', source: 'oauth', models: ['gpt-6'] }),
    ]
    const before = [...providers]
    preferredConnectedProvider(providers)
    expect(providers).toEqual(before)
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
