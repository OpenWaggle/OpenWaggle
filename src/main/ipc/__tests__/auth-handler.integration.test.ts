import { toHostUiJsonValue } from '@shared/host-ui-json'
import type { HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OAuthLoginHandlers } from '../../ports/provider-oauth-service'

const mocks = vi.hoisted(() => ({
  handle: vi.fn<(channel: string, listener: (...args: unknown[]) => unknown) => void>(),
  invokeHost:
    vi.fn<(channel: HostBackedGuiChannel, args: readonly unknown[]) => Promise<unknown>>(),
  broadcast: vi.fn<(channel: string, ...args: unknown[]) => void>(),
  openExternal: vi.fn(async (_url: string) => undefined),
  login: (_handlers: OAuthLoginHandlers) => Promise.resolve(),
}))

vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle, on: vi.fn() } }))
vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUiRaw: mocks.invokeHost,
}))
vi.mock('../../gui-runtime', () => ({
  runGuiEffect: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromise(effect),
  runGuiEffectExit: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromiseExit(effect),
}))
vi.mock('../../utils/broadcast', () => ({ broadcastToWindows: mocks.broadcast }))
vi.mock('../../desktop-ui', () => ({ openExternal: mocks.openExternal }))

import { acquireDesktopAppPresence } from '../../application/desktop-notifications/desktop-app-presence'
import { dispatchHostUiRequest } from '../../application/host-ui-request-dispatcher'
import { ProviderAuthService } from '../../ports/provider-auth-service'
import { ProviderOAuthService } from '../../ports/provider-oauth-service'
import { relaySessionlessMachineEvent } from '../../session-host/session-host-sessionless-relay'
import { installSessionHostEventPublisher } from '../../session-host/session-host-events'
import { registerAuthHandlers } from '../auth-handler'

const AUTH_URL = 'https://auth.example.com/oauth/authorize?state=s'

const hostServices = Layer.mergeAll(
  Layer.succeed(
    ProviderOAuthService,
    ProviderOAuthService.of({
      listProviders: () => Effect.succeed(['openrouter', 'openai']),
      login: (_provider, handlers) => Effect.promise(() => mocks.login(handlers)),
      logout: () => Effect.void,
      isConnected: () => Effect.succeed(false),
      getAccountInfo: (provider) =>
        Effect.succeed({ provider, connected: false, label: 'Not connected' }),
    }),
  ),
  Layer.succeed(
    ProviderAuthService,
    ProviderAuthService.of({
      setApiKey: () =>
        Effect.succeed({
          configured: true,
          source: 'api-key',
          apiKeyConfigured: true,
          apiKeySource: 'api-key',
          oauthConnected: false,
        }),
    }),
  ),
)

/** The fakes provide what these operations use; the dispatcher's type names every Host service. */
function runInHost<A>(effect: Effect.Effect<A, unknown, unknown>) {
  return Effect.runPromise(fromAny<Effect.Effect<A, unknown>, typeof effect>(effect))
}

/** The Session Host answering the window's Host UI call, as `local-session-command-dispatcher` does. */
async function hostAnswers(channel: HostBackedGuiChannel, args: readonly unknown[]) {
  const response = await runInHost(
    dispatchHostUiRequest({
      caller: { callerId: 'gui:local-user' },
      negotiatedRevision: LOCAL_SESSION_MACHINE_WORK_REVISION,
      request: {
        contractVersion: 1,
        requestId: 'request-1',
        channel,
        args: args.map((value) =>
          value === undefined
            ? { kind: 'undefined' as const }
            : { kind: 'value' as const, value: toHostUiJsonValue(value) },
        ),
      },
    }).pipe(Effect.provide(hostServices)),
  )
  const { result } = response.response
  return { handled: true, result: result.kind === 'value' ? result.value : undefined }
}

function invoke(channel: string, ...args: unknown[]) {
  const handler = mocks.handle.mock.calls.find(([registered]) => registered === channel)?.[1]
  if (!handler) throw new Error(`Missing IPC handler: ${channel}`)
  return handler({ sender: {} }, ...args)
}

let releasePublisher = () => {}
let releasePresence = () => {}

beforeEach(() => {
  mocks.handle.mockReset()
  mocks.broadcast.mockReset()
  mocks.openExternal.mockClear()
  mocks.invokeHost.mockReset().mockImplementation(hostAnswers)
  // The window's event subscription: the Host's sessionless events reach its relay.
  releasePublisher = installSessionHostEventPublisher((payload) => {
    relaySessionlessMachineEvent(payload)
  })
  releasePresence = acquireDesktopAppPresence()
  registerAuthHandlers()
})

afterEach(() => {
  releasePublisher()
  releasePresence()
})

// Settings > Providers in the desktop app, with the sign-in running in the Session Host (ADR 0079).
describe('provider sign-in from the desktop window', () => {
  it('relays every auth channel to the Session Host', () => {
    expect(mocks.handle.mock.calls.map(([channel]) => channel)).toEqual([
      'auth:start-oauth',
      'auth:submit-code',
      'auth:cancel-oauth',
      'auth:set-api-key',
      'auth:disconnect',
      'auth:get-account-info',
      'auth:get-account-infos',
    ])
  })

  it('shows the statuses in every window and opens the sign-in page once', async () => {
    mocks.login = async (handlers) => handlers.onAuthUrl(AUTH_URL, 'Continue in your browser.')

    await invoke('auth:start-oauth', 'openai')

    expect(mocks.invokeHost).toHaveBeenCalledWith('auth:start-oauth', ['openai'])
    expect(mocks.broadcast.mock.calls).toEqual([
      ['auth:oauth-status', { type: 'in-progress', provider: 'openai' }],
      [
        'auth:oauth-status',
        {
          type: 'awaiting-code',
          provider: 'openai',
          authUrl: AUTH_URL,
          instructions: 'Continue in your browser.',
        },
      ],
      ['auth:oauth-status', { type: 'success', provider: 'openai' }],
    ])
    expect(mocks.openExternal).toHaveBeenCalledOnce()
    expect(mocks.openExternal).toHaveBeenCalledWith(AUTH_URL)
  })

  it('returns account info from the Host', async () => {
    await expect(invoke('auth:get-account-info', 'openrouter')).resolves.toEqual({
      provider: 'openrouter',
      connected: false,
      label: 'Not connected',
    })
    await expect(invoke('auth:get-account-info', '')).rejects.toThrow('Invalid OAuth provider')
  })

  it('shows the idle status after a disconnect', async () => {
    await invoke('auth:disconnect', 'openai')

    expect(mocks.broadcast).toHaveBeenCalledWith('auth:oauth-status', { type: 'idle' })
  })

  it('never answers a channel itself when no Session Host is attached (A-F5)', async () => {
    mocks.invokeHost.mockResolvedValue({ handled: false })

    await expect(invoke('auth:set-api-key', 'openrouter', 'sk-test')).rejects.toThrow(
      'needs the Session Host',
    )
  })
})
