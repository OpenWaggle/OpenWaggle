/**
 * Provider sign-in and API keys as Session Host operations (ADR 0079, package E). The Host signs
 * in to Pi's providers for every client: it writes Pi's `auth.json`, sends each sign-in's status
 * to the desktop windows as a `provider-sign-in-status` event, and asks a connected desktop app to
 * open the sign-in page.
 */
import type { OAuthAccountInfo, OAuthFlowStatus, OAuthProvider } from '@shared/types/auth'
import { isOAuthProvider } from '@shared/types/auth'
import * as Effect from 'effect/Effect'
import { requestClientAction } from '../application/client-requests'
import { isDesktopAppConnected } from '../application/desktop-notifications/desktop-app-presence'
import { recordUsageStatisticsObservation } from '../application/usage-statistics-recording'
import { createLogger } from '../logger'
import { ProviderAuthService } from '../ports/provider-auth-service'
import { ProviderOAuthService } from '../ports/provider-oauth-service'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import {
  cancelOAuth,
  disconnect,
  getAccountInfo,
  type ProviderSignInEnvironment,
  signInStatusesInProgress,
  startOAuth,
  submitCode,
} from './provider-sign-in-flows'
import { runSignInChecksWhileDesktopAppConnected } from './provider-sign-in-lifecycle'

const logger = createLogger('auth')

/** More providers than Pi offers OAuth for is not a real request. */
const MAX_ACCOUNT_INFO_PROVIDERS = 64

function refused(message: string) {
  return Effect.fail(new Error(message))
}

function toError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function openSignInPage(url: string, provider: OAuthProvider) {
  try {
    const outcome = requestClientAction({ kind: 'open-url', url, purpose: 'provider-sign-in' })
    if (outcome === 'no-client') {
      logger.info('No desktop app is connected to open the sign-in page', { provider })
    }
  } catch (error) {
    logger.warn('Did not ask a client to open the sign-in page', {
      provider,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * Where a sign-in's statuses go: every desktop window shows them, and a completed sign-in counts
 * once for Usage statistics, in the Host's recorder.
 */
const signInEnvironment = Effect.gen(function* () {
  const oauth = yield* ProviderOAuthService
  const runFork = Effect.runForkWith(yield* Effect.context())
  const emitStatus = (status: OAuthFlowStatus) => {
    publishSessionHostEvent({ kind: 'provider-sign-in-status', status })
    if (status.type === 'success') {
      runFork(recordUsageStatisticsObservation({ kind: 'provider-connected' }))
    }
  }
  return { oauth, emitStatus, openPage: openSignInPage } satisfies ProviderSignInEnvironment
})

function validateOAuthProvider(provider: unknown) {
  return Effect.gen(function* () {
    if (typeof provider !== 'string' || !isOAuthProvider(provider)) {
      return yield* refused(`Invalid OAuth provider: ${String(provider)}`)
    }

    const oauthService = yield* ProviderOAuthService
    const providers = yield* oauthService.listProviders()
    if (!providers.includes(provider)) {
      return yield* refused(`Provider does not support OAuth: ${provider}`)
    }

    return provider
  })
}

/**
 * Runs a sign-in until it ends. When the caller goes away (its connection closed, so this call is
 * interrupted), the sign-in stops, as it did when the desktop app that ran it quit.
 */
export function startProviderSignInOperation(rawProvider: unknown) {
  return Effect.gen(function* () {
    const provider = yield* validateOAuthProvider(rawProvider)
    const environment = yield* signInEnvironment
    const caller = new AbortController()
    yield* Effect.tryPromise({
      try: () => startOAuth(provider, environment, caller.signal),
      catch: toError,
    }).pipe(Effect.onInterrupt(() => Effect.sync(() => caller.abort())))
  })
}

export function submitProviderSignInCodeOperation(rawProvider: unknown, code: unknown) {
  return Effect.gen(function* () {
    const provider = yield* validateOAuthProvider(rawProvider)
    if (typeof code !== 'string') return yield* refused('A sign-in answer must be text.')
    submitCode(provider, code)
  })
}

export function cancelProviderSignInOperation(rawProvider: unknown) {
  return Effect.gen(function* () {
    const provider = yield* validateOAuthProvider(rawProvider)
    const environment = yield* signInEnvironment
    yield* Effect.tryPromise({ try: () => cancelOAuth(provider, environment), catch: toError })
  })
}

export function disconnectProviderOperation(rawProvider: unknown) {
  return Effect.gen(function* () {
    const provider = yield* validateOAuthProvider(rawProvider)
    const environment = yield* signInEnvironment
    yield* Effect.tryPromise({ try: () => disconnect(provider, environment.oauth), catch: toError })
    environment.emitStatus({ type: 'idle' })
  })
}

export function setProviderApiKeyOperation(provider: unknown, apiKey: unknown) {
  return Effect.gen(function* () {
    if (typeof provider !== 'string' || typeof apiKey !== 'string') {
      return yield* refused('An API key needs a provider and a key.')
    }
    const providerAuth = yield* ProviderAuthService
    const state = yield* providerAuth.setApiKey(provider, apiKey)
    if (apiKey.trim()) yield* recordUsageStatisticsObservation({ kind: 'provider-connected' })
    return state
  })
}

export function getProviderAccountInfoOperation(rawProvider: unknown) {
  return Effect.gen(function* () {
    const provider = yield* validateOAuthProvider(rawProvider)
    const oauth = yield* ProviderOAuthService
    return yield* Effect.tryPromise({ try: () => getAccountInfo(provider, oauth), catch: toError })
  })
}

/**
 * The accounts of `rawProviders`. A window reads them when it opens, so the sign-ins among them
 * still in progress are announced again: a window opened during one shows it, with its link.
 */
export function getProviderAccountInfosOperation(rawProviders: unknown) {
  return Effect.gen(function* () {
    if (!Array.isArray(rawProviders) || rawProviders.length > MAX_ACCOUNT_INFO_PROVIDERS) {
      return yield* refused('Providers must be a short list of OAuth providers.')
    }
    const validated: OAuthProvider[] = []
    for (const provider of rawProviders) {
      if (typeof provider !== 'string') {
        return yield* refused('OAuth providers must be strings.')
      }
      validated.push(yield* validateOAuthProvider(provider))
    }
    const unique = [...new Set(validated)]
    const environment = yield* signInEnvironment
    for (const status of signInStatusesInProgress(unique)) environment.emitStatus(status)
    const settled = yield* Effect.promise(() =>
      Promise.allSettled(unique.map((provider) => getAccountInfo(provider, environment.oauth))),
    )
    // One provider's failure leaves only its account out, as separate reads did.
    const result: Partial<Record<OAuthProvider, OAuthAccountInfo>> = {}
    settled.forEach((outcome, index) => {
      const provider = unique[index]
      if (provider && outcome.status === 'fulfilled') result[provider] = outcome.value
    })
    return result
  })
}

/**
 * The Host's sign-in checks (expired OAuth sign-ins), running while a desktop app is connected.
 * Started with the Host's services once it listens.
 */
export const runProviderSignInChecksBackground = Effect.gen(function* () {
  const environment = yield* signInEnvironment
  const stop = runSignInChecksWhileDesktopAppConnected({
    oauth: environment.oauth,
    emitStatus: environment.emitStatus,
    desktopAppConnected: isDesktopAppConnected,
  })
  yield* Effect.addFinalizer(() => Effect.sync(stop))
})
