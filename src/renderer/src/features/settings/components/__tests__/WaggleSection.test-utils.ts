import { LineupId, SupportedModelId, WagglePresetId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { Lineup, LineupInput } from '@shared/types/parallel-waggle'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { WagglePreset } from '@shared/types/waggle'

export const PROJECT_PATH = '/tmp/openwaggle-project'

export const PROVIDER_MODELS: ProviderInfo[] = [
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
      supportsOAuth: true,
    },
    models: [
      {
        id: SupportedModelId('anthropic/claude-sonnet-4-5'),
        modelId: 'claude-sonnet-4-5',
        name: 'Claude Sonnet 4.5',
        provider: 'anthropic',
        available: true,
        availableThinkingLevels: ['off', 'minimal', 'low', 'medium', 'high'],
      },
      {
        id: SupportedModelId('anthropic/claude-opus-4'),
        modelId: 'claude-opus-4',
        name: 'Claude Opus 4',
        provider: 'anthropic',
        available: true,
        availableThinkingLevels: ['off', 'minimal', 'low', 'medium', 'high'],
      },
      {
        // A router that picks a model per request: never an Attempt of a Parallel Waggle.
        id: SupportedModelId('anthropic/auto'),
        modelId: 'auto',
        name: 'Auto',
        provider: 'anthropic',
        available: true,
        availableThinkingLevels: ['off'],
        virtual: true,
      },
    ],
  },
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
      supportsOAuth: false,
    },
    models: [
      {
        id: SupportedModelId('openai/gpt-5'),
        modelId: 'gpt-5',
        name: 'GPT-5',
        provider: 'openai',
        available: true,
        availableThinkingLevels: ['low', 'medium', 'high'],
      },
    ],
  },
]

export const SONNET = SupportedModelId('anthropic/claude-sonnet-4-5')
export const OPUS = SupportedModelId('anthropic/claude-opus-4')
export const GPT = SupportedModelId('openai/gpt-5')
export const AUTO = SupportedModelId('anthropic/auto')

/** Settings with every catalog model enabled, as the model picker offers them. */
export const ENABLED_MODELS_SETTINGS = {
  ...DEFAULT_SETTINGS,
  projectPath: PROJECT_PATH,
  selectedModel: SONNET,
  enabledModels: [SONNET, OPUS, GPT, AUTO],
}

export function createLineup(overrides?: Partial<Lineup>) {
  return {
    id: LineupId('lineup-1'),
    name: 'Frontier duo',
    models: [
      { model: SONNET, thinkingLevel: 'high', attempts: 1 },
      { model: GPT, thinkingLevel: 'medium', attempts: 2 },
    ],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } satisfies Lineup
}

export function createPreset(overrides?: Partial<WagglePreset>) {
  return {
    id: WagglePresetId('preset-1'),
    name: 'Review Pair',
    description: 'Custom: Finds regressions before they land.',
    config: {
      mode: 'sequential',
      agents: [
        {
          label: 'Reviewer',
          model: SupportedModelId('anthropic/claude-sonnet-4-5'),
          roleDescription: 'Finds regressions before they land.',
          color: 'blue',
        },
        {
          label: 'Implementer',
          model: SupportedModelId('anthropic/claude-opus-4'),
          roleDescription: 'Shapes the implementation details.',
          color: 'amber',
        },
      ],
      stop: { stopEarlyOnAgreement: true, maxTurns: 8 },
    },
    isBuiltIn: false,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } satisfies WagglePreset
}

/**
 * What the Host has stored, for a page test: a save writes it, so the page's refetch finds what it
 * saved. A save with an empty id (a new Pair) or no id (a new Lineup) is given one, as the Host does.
 */
export function createPresetStore(initial: WagglePreset[] = []) {
  const store = { pairs: initial, created: 0 }
  return {
    list: async () => store.pairs,
    save: async (pair: WagglePreset) => {
      store.created += pair.id === '' ? 1 : 0
      const saved =
        pair.id === '' ? { ...pair, id: WagglePresetId(`created-${String(store.created)}`) } : pair
      store.pairs = store.pairs.some((entry) => entry.id === saved.id)
        ? store.pairs.map((entry) => (entry.id === saved.id ? saved : entry))
        : [...store.pairs, saved]
      return saved
    },
    remove: async (id: string) => {
      store.pairs = store.pairs.filter((entry) => entry.id !== id)
    },
    reset: (pairs: WagglePreset[]) => {
      store.pairs = pairs
      store.created = 0
    },
  }
}

export function createLineupStore(initial: Lineup[] = []) {
  const store = { lineups: initial, created: 0 }
  return {
    list: async () => store.lineups,
    save: async (input: LineupInput) => {
      store.created += input.id === undefined ? 1 : 0
      const saved: Lineup = {
        id: input.id ?? LineupId(`created-${String(store.created)}`),
        name: input.name,
        models: input.models,
        createdAt: 1,
        updatedAt: 2,
      }
      store.lineups = store.lineups.some((entry) => entry.id === saved.id)
        ? store.lineups.map((entry) => (entry.id === saved.id ? saved : entry))
        : [...store.lineups, saved]
      return saved
    },
    remove: async (id: string) => {
      store.lineups = store.lineups.filter((entry) => entry.id !== id)
    },
    reset: (lineups: Lineup[]) => {
      store.lineups = lineups
      store.created = 0
    },
  }
}
