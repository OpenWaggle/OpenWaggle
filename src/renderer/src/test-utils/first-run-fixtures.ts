import { SupportedModelId } from '@shared/types/brand'
import type { ProviderAuthSource, ProviderInfo } from '@shared/types/llm'

/** A Pi catalog provider for first-run tests: connected through `source`, or not at all. */
export function catalogProvider(input: {
  readonly provider: string
  readonly displayName?: string
  readonly source?: ProviderAuthSource
  readonly models?: readonly string[]
  readonly supportsOAuth?: boolean
  readonly apiKeyManagementUrl?: string
}) {
  const source = input.source ?? 'none'
  const configured = source !== 'none'
  return {
    provider: input.provider,
    displayName: input.displayName ?? input.provider,
    ...(input.apiKeyManagementUrl === undefined
      ? {}
      : { apiKeyManagementUrl: input.apiKeyManagementUrl }),
    auth: {
      configured,
      source,
      apiKeyConfigured: source === 'api-key' || source === 'environment-or-custom',
      apiKeySource: source === 'oauth' ? 'none' : source,
      oauthConnected: source === 'oauth',
      supportsApiKey: true,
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
