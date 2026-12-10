import type { HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS } from '@shared/types/host-ui-machine-channels/provider-sign-in'
import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import type { ProviderCredentialState } from '@shared/types/llm'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { acquireDesktopAppPresence } from '../../application/desktop-notifications/desktop-app-presence'
import { dispatchHostUiRequest } from '../../application/host-ui-request-dispatcher'
import { ProviderAuthService } from '../../ports/provider-auth-service'
import type { OAuthLoginHandlers } from '../../ports/provider-oauth-service'
import { ProviderOAuthService } from '../../ports/provider-oauth-service'
import { isSessionHostEventEnvelope } from '../../session-host/local-session-event-validation'
import { installSessionHostEventPublisher } from '../../session-host/session-host-events'
import { testOAuth } from './provider-sign-in.test-support'

export const AUTH_URL = 'https://auth.example.com/oauth/authorize?state=s'

/** What Pi's login does in a test: set `steps` to drive the flow's handlers. */
export const login = {
  steps: (_handlers: OAuthLoginHandlers) => Promise.resolve(),
}
/** What Pi answers once a key is saved: the provider signs in with it. */
export const SAVED_KEY_STATE = {
  configured: true,
  source: 'api-key',
  apiKeyConfigured: true,
  apiKeySource: 'api-key',
  oauthConnected: false,
} as const satisfies ProviderCredentialState
export const setApiKey = vi.fn((_provider: string, _apiKey: string) =>
  Effect.succeed<ProviderCredentialState>(SAVED_KEY_STATE),
)
export const logout = vi.fn((_provider: string) => Effect.void)

const services = Layer.mergeAll(
  Layer.succeed(
    ProviderOAuthService,
    ProviderOAuthService.of(
      testOAuth(['openai-codex', 'anthropic'], (handlers) => login.steps(handlers), { logout }),
    ),
  ),
  Layer.succeed(ProviderAuthService, ProviderAuthService.of({ setApiKey })),
)

/** The fakes provide what these operations use; the dispatcher's type names every Host service. */
function runInHost<A>(effect: Effect.Effect<A, unknown, unknown>) {
  return Effect.runPromise(fromAny<Effect.Effect<A, unknown>, typeof effect>(effect))
}

type SignInChannel = (typeof HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS)[number]

/** A desktop window's Host UI call, as the Session Host dispatches it. */
export function call(channel: SignInChannel, args: readonly unknown[], signal?: AbortSignal) {
  return runInHost(
    dispatchHostUiRequest({
      caller: { callerId: 'gui:local-user' },
      negotiatedRevision: LOCAL_SESSION_MACHINE_WORK_REVISION,
      request: {
        contractVersion: 1,
        requestId: `request-${channel}`,
        channel,
        args: args.map((value) => ({ kind: 'value' as const, value })),
      },
      ...(signal ? { signal } : {}),
    }).pipe(Effect.provide(services)),
  ).then((response) =>
    response.response.result.kind === 'value' ? response.response.result.value : undefined,
  )
}

const host: {
  published: SessionHostEventPayload[]
  releasePublisher: () => void
  releasePresence: (() => void) | null
} = { published: [], releasePublisher: () => {}, releasePresence: null }

/** Records the Host's events in each test of the calling file and resets the fakes. */
export function recordHostEventsPerTest() {
  beforeEach(() => {
    host.published = []
    host.releasePublisher = installSessionHostEventPublisher((payload) =>
      host.published.push(payload),
    )
    setApiKey.mockClear()
    logout.mockClear()
  })
  afterEach(() => {
    host.releasePublisher()
    host.releasePresence?.()
    host.releasePresence = null
  })
}

/** A desktop app connects until the test ends. */
export function connectDesktopApp() {
  host.releasePresence = acquireDesktopAppPresence()
}

/** Forgets the events so far. */
export function clearEvents() {
  host.published = []
}

export function statuses() {
  return host.published.flatMap((payload) =>
    payload.kind === 'provider-sign-in-status' ? [payload.status] : [],
  )
}

export function clientRequests() {
  return host.published.flatMap((payload) => (payload.kind === 'client-request' ? [payload] : []))
}

/** Every published payload decodes as the event envelope the desktop app reads. */
export function expectEveryEventDecodes() {
  host.published.forEach((payload, sequence) => {
    expect(
      isSessionHostEventEnvelope({
        cursor: { hostInstanceId: 'host-1', sequence },
        timestamp: 1,
        payload,
      }),
    ).toBe(true)
  })
}

/** Starts a sign-in that waits for a pasted code, and returns it once it asks. */
export async function signInAwaitingCode() {
  const answers: string[] = []
  login.steps = async (handlers) => {
    handlers.onAuthUrl(AUTH_URL)
    answers.push(await handlers.onManualCodeInput({ message: 'Paste the code' }))
  }
  const signIn = call('auth:start-oauth', ['openai-codex'])
  await vi.waitFor(() => expect(statuses().at(-1)).toMatchObject({ prompt: expect.anything() }))
  return { signIn, answers }
}
