import type { OAuthFlowStatus, OAuthInputPrompt, OAuthProvider } from '@shared/types/auth'
import * as Effect from 'effect/Effect'
import { createLogger } from '../logger'
import type { ProviderOAuthServiceShape } from '../ports/provider-oauth-service'
import { recordSignInConnectivity } from './provider-sign-in-lifecycle'

const logger = createLogger('auth')

export type StatusEmitter = (status: OAuthFlowStatus) => void

/**
 * What a provider sign-in runs with. The Session Host runs every sign-in (ADR 0079): Pi's OAuth,
 * statuses that reach every desktop window, and a request to a client to open the sign-in page.
 */
export interface ProviderSignInEnvironment {
  readonly oauth: ProviderOAuthServiceShape
  readonly emitStatus: StatusEmitter
  /** Asks a client to open a sign-in page; the status carries the link either way. */
  readonly openPage: (url: string, provider: OAuthProvider) => void
}

interface PendingOAuthInputHandler {
  readonly resolve: (input: string) => void
  readonly reject: (error: Error) => void
}

interface InFlightOAuthFlow {
  readonly promise: Promise<void>
  readonly controller: AbortController
  /** Sends a status of this sign-in and keeps it as its latest. */
  readonly emitStatus: StatusEmitter
}

const pendingInputHandlers = new Map<OAuthProvider, PendingOAuthInputHandler>()
const inFlightOAuthFlows = new Map<OAuthProvider, InFlightOAuthFlow>()
/** Sign-ins the person cancelled: a credential Pi saves after that is removed again. */
const canceledOAuthFlows = new Set<OAuthProvider>()
/** The last status of each sign-in in progress, for a window that opens during it. */
const latestFlowStatuses = new Map<OAuthProvider, OAuthFlowStatus>()

/**
 * Hands the person's answer to the sign-in waiting for it. The sign-in shows as in progress again,
 * so a window opened after the answer does not ask for it a second time.
 */
export function submitCode(provider: OAuthProvider, code: string) {
  const handler = pendingInputHandlers.get(provider)
  if (handler) {
    pendingInputHandlers.delete(provider)
    handler.resolve(code)
    inFlightOAuthFlows.get(provider)?.emitStatus({ type: 'in-progress', provider })
  }
}

/**
 * Runs a sign-in to its end. `callerSignal` aborts when whoever started it went away, such as a
 * desktop app that quit: the sign-in stops, as it did when it ran in the app's own process.
 */
export async function startOAuth(
  provider: OAuthProvider,
  environment: ProviderSignInEnvironment,
  callerSignal?: AbortSignal,
) {
  if (inFlightOAuthFlows.has(provider)) {
    const message = 'A sign-in attempt is already in progress for this provider.'
    environment.emitStatus({ type: 'error', provider, message })
    throw new Error(message)
  }

  const controller = new AbortController()
  const emitStatus: StatusEmitter = (status) => {
    latestFlowStatuses.set(provider, status)
    environment.emitStatus(status)
  }
  const flowPromise = runOAuthFlow(
    provider,
    { ...environment, emitStatus },
    controller.signal,
  ).finally(() => {
    inFlightOAuthFlows.delete(provider)
    canceledOAuthFlows.delete(provider)
    latestFlowStatuses.delete(provider)
    callerSignal?.removeEventListener('abort', abandon)
  })
  const flow = { promise: flowPromise, controller, emitStatus }
  /**
   * The caller went away, which is not a cancel: if Pi still finishes the sign-in, its credential
   * stays.
   */
  function abandon() {
    if (inFlightOAuthFlows.get(provider) !== flow) return
    logger.info('OAuth flow abandoned by its caller', { provider })
    stopFlow(provider, flow)
  }
  inFlightOAuthFlows.set(provider, flow)
  if (callerSignal?.aborted) abandon()
  else callerSignal?.addEventListener('abort', abandon, { once: true })
  await flowPromise
}

function stopFlow(provider: OAuthProvider, flow: InFlightOAuthFlow) {
  flow.controller.abort()

  const pending = pendingInputHandlers.get(provider)
  if (pending) {
    pendingInputHandlers.delete(provider)
    pending.reject(new Error('Login cancelled'))
  }
}

export async function cancelOAuth(provider: OAuthProvider, environment: ProviderSignInEnvironment) {
  const flow = inFlightOAuthFlows.get(provider)
  if (!flow) {
    environment.emitStatus({ type: 'idle' })
    return
  }

  canceledOAuthFlows.add(provider)
  stopFlow(provider, flow)
  await logoutOAuthProvider(provider, environment.oauth)
  recordSignInConnectivity(provider, false)
  environment.emitStatus({ type: 'idle' })
  logger.info('OAuth flow cancelled', { provider })
}

/** The last status of each of `providers` whose sign-in is in progress. */
export function signInStatusesInProgress(providers: readonly OAuthProvider[]) {
  const statuses: OAuthFlowStatus[] = []
  for (const provider of providers) {
    const status = latestFlowStatuses.get(provider)
    if (status) statuses.push(status)
  }
  return statuses
}

async function runOAuthFlow(
  provider: OAuthProvider,
  environment: ProviderSignInEnvironment,
  signal: AbortSignal,
) {
  const { emitStatus } = environment
  emitStatus({ type: 'in-progress', provider })
  // The latest sign-in link and its instructions, shown with every later prompt so a user whose
  // browser runs elsewhere (copy-code sign-in) can open it there.
  let link: { readonly authUrl: string; readonly instructions?: string } | null = null
  const awaitingInput = (prompt?: OAuthInputPrompt) =>
    ({
      type: 'awaiting-code',
      provider,
      ...link,
      ...(prompt ? { prompt } : {}),
    }) satisfies OAuthFlowStatus

  try {
    await Effect.runPromise(
      environment.oauth.login(provider, {
        onAuthUrl: (url, instructions) => {
          link = { authUrl: url, ...(instructions ? { instructions } : {}) }
          environment.openPage(url, provider)
          // A sign-in that finishes in the browser asks nothing more, so its instructions and
          // link are all there is to show while it waits.
          emitStatus(awaitingInput())
        },
        onDeviceCode: (deviceCode) => {
          environment.openPage(deviceCode.verificationUri, provider)
          emitStatus({ type: 'awaiting-code', provider, deviceCode })
        },
        onSelect: async (selection) => {
          if (selection.options.length === 0) return undefined
          emitStatus({ type: 'awaiting-selection', provider, selection })
          return createOAuthInputPromise(provider)
        },
        onPrompt: async (prompt, promptSignal) => {
          emitStatus(awaitingInput(prompt))
          return createOAuthInputPromise(provider, { signal: promptSignal, emitStatus })
        },
        onProgress: () => {
          emitStatus({ type: 'in-progress', provider })
        },
        onManualCodeInput: (prompt, promptSignal) => {
          emitStatus(awaitingInput(prompt))
          return createOAuthInputPromise(provider, { signal: promptSignal, emitStatus })
        },
        signal,
      }),
    )

    // Pi finished after the person cancelled: remove what it saved. After the caller went away
    // instead, the sign-in still counts.
    if (canceledOAuthFlows.has(provider)) {
      await logoutOAuthProvider(provider, environment.oauth)
      emitStatus({ type: 'idle' })
      return
    }

    recordSignInConnectivity(provider, true)
    emitStatus({ type: 'success', provider })
    logger.info('OAuth flow completed', { provider })
  } catch (err) {
    if (signal.aborted || canceledOAuthFlows.has(provider)) {
      emitStatus({ type: 'idle' })
      return
    }

    const message = err instanceof Error ? err.message : 'Unknown OAuth error'
    logger.warn('OAuth flow failed', { provider, error: message })
    emitStatus({ type: 'error', provider, message })
    throw err
  } finally {
    const pending = pendingInputHandlers.get(provider)
    if (pending) {
      pendingInputHandlers.delete(provider)
      pending.reject(new Error('Sign-in flow closed before an authorization code was submitted.'))
    }
  }
}

/**
 * The answer the user types or pastes. `signal` aborts when the sign-in no longer needs it, such
 * as when the browser callback finished it first: the field goes away and the sign-in shows as in
 * progress again.
 */
function createOAuthInputPromise(
  provider: OAuthProvider,
  cancellation?: { readonly signal: AbortSignal | undefined; readonly emitStatus: StatusEmitter },
) {
  const existingPending = pendingInputHandlers.get(provider)
  if (existingPending) {
    pendingInputHandlers.delete(provider)
    existingPending.reject(
      new Error('A new sign-in attempt was started before the previous one completed.'),
    )
  }

  const inputPromise = new Promise<string>((resolve, reject) => {
    const pending = { resolve, reject }
    pendingInputHandlers.set(provider, pending)
    cancellation?.signal?.addEventListener(
      'abort',
      () => {
        if (pendingInputHandlers.get(provider) !== pending) return
        pendingInputHandlers.delete(provider)
        reject(new Error('The sign-in no longer needs this answer.'))
        cancellation.emitStatus({ type: 'in-progress', provider })
      },
      { once: true },
    )
  })
  void inputPromise.catch(() => {})
  return inputPromise
}

function logoutOAuthProvider(provider: OAuthProvider, oauth: ProviderOAuthServiceShape) {
  return Effect.runPromise(oauth.logout(provider))
}

export async function disconnect(provider: OAuthProvider, oauth: ProviderOAuthServiceShape) {
  await logoutOAuthProvider(provider, oauth)

  logger.info('Disconnected OAuth provider', { provider })
}

export function getAccountInfo(provider: OAuthProvider, oauth: ProviderOAuthServiceShape) {
  return Effect.runPromise(oauth.getAccountInfo(provider))
}
