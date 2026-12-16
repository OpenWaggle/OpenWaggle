import { SupportedModelId } from '@shared/types/brand'
import type { ProviderAuthSource, ProviderInfo } from '@shared/types/llm'

/** A Pi catalog provider for first-run tests: connected through `source`, or not at all. */
export function catalogProvider(input: {
  readonly provider: string
  readonly displayName?: string
  readonly source?: ProviderAuthSource
  readonly models?: readonly string[]
  readonly supportsOAuth?: boolean
  readonly supportsApiKey?: boolean
  readonly apiKeyManagementUrl?: string
  /** Pi's default model id, as the Host reports it for a signed-in provider. */
  readonly defaultModelId?: string
}) {
  const source = input.source ?? 'none'
  const configured = source !== 'none'
  return {
    provider: input.provider,
    displayName: input.displayName ?? input.provider,
    ...(input.apiKeyManagementUrl === undefined
      ? {}
      : { apiKeyManagementUrl: input.apiKeyManagementUrl }),
    ...(input.defaultModelId === undefined ? {} : { defaultModelId: input.defaultModelId }),
    auth: {
      configured,
      source,
      apiKeyConfigured: source === 'api-key' || source === 'environment-or-custom',
      apiKeySource: source === 'oauth' ? 'none' : source,
      oauthConnected: source === 'oauth',
      supportsApiKey: input.supportsApiKey ?? true,
      supportsOAuth: input.supportsOAuth ?? false,
    },
    models: (input.models ?? []).map((modelId) => ({
      id: SupportedModelId(`${input.provider}/${modelId}`),
      modelId,
      name: modelId,
      provider: input.provider,
      available: configured,
      availableThinkingLevels: ['off'],
    })),
  } satisfies ProviderInfo
}

/** A catalog with nothing connected: sign-ins, API keys, and one that needs more than a key. */
export const NOT_CONNECTED: ProviderInfo[] = [
  catalogProvider({ provider: 'openai', displayName: 'OpenAI', models: ['gpt-6'] }),
  catalogProvider({
    provider: 'anthropic',
    displayName: 'Anthropic',
    models: ['claude-sonnet-5-5'],
    supportsOAuth: true,
    apiKeyManagementUrl: 'https://console.anthropic.com/settings/keys',
  }),
  catalogProvider({
    provider: 'github-copilot',
    displayName: 'GitHub Copilot',
    models: ['gpt-6'],
    supportsOAuth: true,
    supportsApiKey: false,
  }),
  catalogProvider({
    provider: 'google',
    displayName: 'Google',
    models: ['gemini-pro-latest'],
    apiKeyManagementUrl: 'https://aistudio.google.com/apikey',
  }),
  catalogProvider({
    provider: 'acme-cloud',
    displayName: 'Acme Cloud',
    models: ['acme-1'],
    supportsApiKey: false,
  }),
]

/** Pi 1.7.0's Anthropic catalog, whose default is claude-opus-5-5. */
export const PI_ANTHROPIC_MODEL_IDS = [
  'claude-fable-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
  'claude-haiku-4-5',
  'claude-haiku-4-5-20251001',
  'claude-haiku-5-5',
  'claude-opus-4-5',
  'claude-opus-4-5-20251101',
  'claude-opus-4-6',
  'claude-opus-4-7',
  'claude-opus-4-8',
  'claude-opus-5',
  'claude-opus-5-5',
  'claude-sonnet-4-5',
  'claude-sonnet-4-5-20250929',
  'claude-sonnet-4-6',
  'claude-sonnet-5',
  'claude-sonnet-5-5',
]

/** Pi 1.7.0's xAI catalog: four models, so all of them start on. */
export const PI_XAI_MODEL_IDS = ['grok-4.3', 'grok-4.5', 'grok-4.6', 'grok-4.7']

/** Anthropic through a key Pi found on the machine, with Pi 1.7.0's catalog and default. */
export const ENV_ANTHROPIC = catalogProvider({
  provider: 'anthropic',
  displayName: 'Anthropic',
  source: 'environment-or-custom',
  models: PI_ANTHROPIC_MODEL_IDS,
  defaultModelId: 'claude-opus-5-5',
  supportsOAuth: true,
})
