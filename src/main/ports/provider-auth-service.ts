import { Context, type Effect } from 'effect'

export interface ProviderAuthServiceShape {
  readonly setApiKey: (providerId: string, apiKey: string) => Effect.Effect<void, Error>
}

export class ProviderAuthService extends Context.Service<
  ProviderAuthService,
  ProviderAuthServiceShape
>()('@openwaggle/ProviderAuthService') {}
