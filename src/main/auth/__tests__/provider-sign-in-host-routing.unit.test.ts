import { requiredHostUiRevision } from '@shared/schemas/local-session-command-revision'
import type { OAuthFlowStatus } from '@shared/types/auth'
import { HOST_UI_REVISION_34_PROVIDER_SIGN_IN_CHANNELS } from '@shared/types/host-ui-machine-channels/provider-sign-in'
import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acquireDesktopAppPresence } from '../../application/desktop-notifications/desktop-app-presence'
import { dispatchHostUiRequest } from '../../application/host-ui-request-dispatcher'
import type { OAuthLoginHandlers } from '../../ports/provider-oauth-service'
import { ProviderAuthService } from '../../ports/provider-auth-service'
import { ProviderOAuthService } from '../../ports/provider-oauth-service'
import { isSessionHostEventEnvelope } from '../../session-host/local-session-event-validation'
import { installSessionHostEventPublisher } from '../../session-host/session-host-events'
import { testOAuth } from './provider-sign-in.test-support'

const AUTH_URL = 'https://auth.example.com/oauth/authorize?state=s'

const login = vi.hoisted(() => ({
  steps: (_handlers: OAuthLoginHandlers) => Promise.resolve(),
}))
const setApiKey = vi.fn((_provider: string, _apiKey: string) => Effect.void)

const services = Layer.mergeAll(
  Layer.succeed(
    ProviderOAuthService,
    ProviderOAuthService.of(
      testOAuth(['openai-codex', 'anthropic'], (handlers) => login.steps(handlers)),
    ),
  ),
  Layer.succeed(ProviderAuthService, ProviderAuthService.of({ setApiKey })),
)

/** The fakes provide what these operations use; the dispatcher's type names every Host service. */
function runInHost<A>(effect: Effect.Effect<A, unknown, unknown>) {
  return Effect.runPromise(fromAny<Effect.Effect<A, unknown>, typeof effect>(effect))
}

type SignInChannel = (typeof HOST_UI_REVISION_34_PROVIDER_SIGN_IN_CHANNELS)[number]

function call(channel: SignInChannel, args: readonly unknown[], signal?: AbortSignal) {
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

let published: SessionHostEventPayload[] = []
let releasePublisher = () => {}
let releasePresence: (() => void) | null = null

function statuses() {
  return published.flatMap((payload) =>
    payload.kind === 'provider-sign-in-status' ? [payload.status] : [],
  )
}

function clientRequests() {
  return published.flatMap((payload) => (payload.kind === 'client-request' ? [payload] : []))
}

beforeEach(() => {
  published = []
  releasePublisher = installSessionHostEventPublisher((payload) => published.push(payload))
  setApiKey.mockClear()
})

afterEach(() => {
  releasePublisher()
  releasePresence?.()
  releasePresence = null
})

describe('provider sign-in in the Session Host (ADR 0079)', () => {
  it('needs revision 34 for every channel it answers', () => {
    for (const channel of HOST_UI_REVISION_34_PROVIDER_SIGN_IN_CHANNELS) {
      expect(requiredHostUiRevision({ channel, args: [] })).toBe(
        LOCAL_SESSION_MACHINE_WORK_REVISION,
      )
    }
  })

  // A window renders only what the event schema lets through: a status missing a field the
  // schema requires would be dropped on the way and the window would never see it.
  it('sends each status as an event the desktop app decodes', async () => {
    const finish = Promise.withResolvers<void>()
    login.steps = async (handlers) => {
      handlers.onAuthUrl(AUTH_URL, 'Continue in your browser.')
      await finish.promise
    }
    const signIn = call('auth:start-oauth', ['openai-codex'])
    await vi.waitFor(() => expect(statuses().at(-1)?.type).toBe('awaiting-code'))
    finish.resolve()
    await signIn

    expect(statuses()).toEqual([
      { type: 'in-progress', provider: 'openai-codex' },
      {
        type: 'awaiting-code',
        provider: 'openai-codex',
        authUrl: AUTH_URL,
        instructions: 'Continue in your browser.',
      },
      { type: 'success', provider: 'openai-codex' },
    ] satisfies OAuthFlowStatus[])
    published.forEach((payload, sequence) => {
      expect(
        isSessionHostEventEnvelope({
          cursor: { hostInstanceId: 'host-1', sequence },
          timestamp: 1,
          payload,
        }),
      ).toBe(true)
    })
  })

  it('asks the connected desktop app to open the sign-in page, once', async () => {
    releasePresence = acquireDesktopAppPresence()
    login.steps = async (handlers) => {
      handlers.onAuthUrl(AUTH_URL)
      handlers.onDeviceCode({
        userCode: 'ABCD',
        verificationUri: 'https://github.com/login/device',
      })
    }

    await call('auth:start-oauth', ['openai-codex'])

    expect(clientRequests().map(({ request }) => [request.url, request.purpose])).toEqual([
      [AUTH_URL, 'provider-sign-in'],
      ['https://github.com/login/device', 'provider-sign-in'],
    ])
  })

  it('never asks a client to open a page outside https and loopback http', async () => {
    releasePresence = acquireDesktopAppPresence()
    login.steps = async (handlers) => {
      handlers.onAuthUrl('file:///etc/passwd')
      handlers.onAuthUrl('http://example.com/callback')
    }

    await call('auth:start-oauth', ['openai-codex'])

    expect(clientRequests()).toEqual([])
    // The link still shows in Settings, where the person decides what to do with it.
    expect(statuses()).toContainEqual(
      expect.objectContaining({ type: 'awaiting-code', authUrl: 'http://example.com/callback' }),
    )
  })

  it('opens nothing when no desktop app is connected; the status carries the link', async () => {
    login.steps = async (handlers) => handlers.onAuthUrl(AUTH_URL)

    await call('auth:start-oauth', ['openai-codex'])

    expect(clientRequests()).toEqual([])
    expect(statuses()).toContainEqual(expect.objectContaining({ authUrl: AUTH_URL }))
  })

  it('stops the sign-in when the desktop app that started it goes away', async () => {
    let flowSignal: AbortSignal | undefined
    login.steps = async (handlers) => {
      flowSignal = handlers.signal
      handlers.onAuthUrl(AUTH_URL)
      await new Promise<void>((resolve) =>
        handlers.signal.addEventListener('abort', () => resolve()),
      )
    }
    const caller = new AbortController()
    const signIn = call('auth:start-oauth', ['openai-codex'], caller.signal)
    await vi.waitFor(() => expect(flowSignal).toBeDefined())

    caller.abort(new Error('Local Session client disconnected.'))

    await expect(signIn).rejects.toThrow('disconnected')
    await vi.waitFor(() => expect(statuses().at(-1)).toEqual({ type: 'idle' }))
    expect(flowSignal?.aborted).toBe(true)
    // A new sign-in starts instead of finding the old one in progress.
    login.steps = async () => undefined
    await expect(call('auth:start-oauth', ['openai-codex'])).resolves.toBeUndefined()
  })

  it('announces a sign-in in progress again when a window reads the accounts', async () => {
    const finish = Promise.withResolvers<void>()
    login.steps = async (handlers) => {
      handlers.onAuthUrl(AUTH_URL)
      await finish.promise
    }
    const signIn = call('auth:start-oauth', ['openai-codex'])
    await vi.waitFor(() => expect(statuses().at(-1)?.type).toBe('awaiting-code'))
    published = []

    const accounts = await call('auth:get-account-infos', [['openai-codex', 'anthropic']])

    expect(accounts).toEqual({
      'openai-codex': { provider: 'openai-codex', connected: false, label: 'Not connected' },
      anthropic: { provider: 'anthropic', connected: false, label: 'Not connected' },
    })
    expect(statuses()).toEqual([
      { type: 'awaiting-code', provider: 'openai-codex', authUrl: AUTH_URL },
    ])
    finish.resolve()
    await signIn
  })

  it('refuses a provider without OAuth, with the message Settings shows', async () => {
    await expect(call('auth:get-account-info', [''])).rejects.toThrow('Invalid OAuth provider')
    await expect(call('auth:disconnect', ['github'])).rejects.toThrow(
      'Provider does not support OAuth: github',
    )
  })

  it('saves an API key through Pi', async () => {
    await call('auth:set-api-key', ['openrouter', 'sk-test'])

    expect(setApiKey).toHaveBeenCalledWith('openrouter', 'sk-test')
    await expect(call('auth:set-api-key', ['openrouter', 42])).rejects.toThrow(
      'An API key needs a provider and a key.',
    )
  })
})
