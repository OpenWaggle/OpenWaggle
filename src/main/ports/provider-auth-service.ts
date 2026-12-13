import type { ProviderCredentialState } from '@shared/types/llm'
import { Context, type Effect } from 'effect'

export interface ProviderAuthServiceShape {
  /** Saves or, with an empty key, clears the provider's API key; answers how it signs in now. */
  readonly setApiKey: (
    providerId: string,
    apiKey: string,
  ) => Effect.Effect<ProviderCredentialState, Error>
}

export class ProviderAuthService extends Context.Service<
  ProviderAuthService,
  ProviderAuthServiceShape
>()('@openwaggle/ProviderAuthService') {}
