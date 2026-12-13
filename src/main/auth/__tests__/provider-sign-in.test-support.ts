import type { OAuthFlowStatus } from '@shared/types/auth'
import * as Effect from 'effect/Effect'
import type {
  OAuthLoginHandlers,
  ProviderOAuthServiceShape,
} from '../../ports/provider-oauth-service'
import type { ProviderSignInEnvironment } from '../provider-sign-in-flows'

/** Pi's OAuth as a test drives it: `login` runs the given steps against the flow's handlers. */
export function testOAuth(
  providers: readonly string[],
  login: (handlers: OAuthLoginHandlers) => Promise<void>,
  overrides: Partial<ProviderOAuthServiceShape> = {},
) {
  return {
    listProviders: () => Effect.succeed(providers),
    login: (_provider, handlers) => Effect.promise(() => login(handlers)),
    logout: () => Effect.void,
    isConnected: () => Effect.succeed(false),
    getAccountInfo: (provider) =>
      Effect.succeed({ provider, connected: false, label: 'Not connected' }),
    ...overrides,
  } satisfies ProviderOAuthServiceShape
}

/** A sign-in environment that records each status and each page it asked a client to open. */
export function recordingEnvironment(oauth: ProviderOAuthServiceShape) {
  const statuses: OAuthFlowStatus[] = []
  const openedPages: string[] = []
  const environment: ProviderSignInEnvironment = {
    oauth,
    emitStatus: (status) => statuses.push(status),
    openPage: (url) => openedPages.push(url),
  }
  return { environment, statuses, openedPages }
}
