import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { useProviderStore } from '@/features/providers/state'

/** A model the Session was set to while its provider was connected. */
export const SIGNED_OUT_MODEL = SupportedModelId('anthropic/claude-fable-5')

/** What the window says about it, which QA round 22 found only under an error's details. */
export const SIGN_IN_SENTENCE =
  'Claude Fable 5 needs a sign-in to Anthropic. Connect Anthropic in Settings > Connections, or choose another model.'

/**
 * The window's catalog with Anthropic signed out: the provider is listed, none of its models is.
 * Reading the catalog again, as a send does before it refuses a model, finds the same.
 */
export function signAnthropicOut() {
  const anthropic: ProviderInfo = {
    provider: 'anthropic',
    displayName: 'Anthropic',
    auth: {
      configured: false,
      source: 'none',
      apiKeyConfigured: false,
      apiKeySource: 'none',
      oauthConnected: false,
      supportsApiKey: true,
      supportsOAuth: true,
    },
    models: [],
  }
  useProviderStore.setState({
    ...useProviderStore.getInitialState(),
    providerModels: [anthropic],
    catalogHydrated: true,
    loadProviderModels: async () => undefined,
  })
}
