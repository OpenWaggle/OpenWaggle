import { requiredHostUiRevision } from '@shared/schemas/local-session-command-revision'
import type { OAuthFlowStatus } from '@shared/types/auth'
import { HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS } from '@shared/types/host-ui-machine-channels/provider-sign-in'
import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import { describe, expect, it, vi } from 'vitest'
import {
  AUTH_URL,
  call,
  clearEvents,
  clientRequests,
  connectDesktopApp,
  expectEveryEventDecodes,
  login,
  recordHostEventsPerTest,
  SAVED_KEY_STATE,
  setApiKey,
  statuses,
} from './provider-sign-in-host.test-support'

recordHostEventsPerTest()

describe('provider sign-in in the Session Host (ADR 0079)', () => {
  it('needs revision 35 for every channel it answers', () => {
    for (const channel of HOST_UI_REVISION_35_PROVIDER_SIGN_IN_CHANNELS) {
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
    expectEveryEventDecodes()
  })

  it('asks the connected desktop app to open the sign-in page, once', async () => {
    connectDesktopApp()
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
    connectDesktopApp()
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
      // Pi stops waiting for the browser and fails, as its OAuth flows do when aborted.
      await new Promise<void>((_resolve, reject) =>
        handlers.signal.addEventListener('abort', () => reject(new Error('Login cancelled'))),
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
    clearEvents()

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

  it('saves an API key through Pi and answers how the provider signs in now', async () => {
    await expect(call('auth:set-api-key', ['openrouter', 'sk-test'])).resolves.toEqual(
      SAVED_KEY_STATE,
    )

    expect(setApiKey).toHaveBeenCalledWith('openrouter', 'sk-test')
    await expect(call('auth:set-api-key', ['openrouter', 42])).rejects.toThrow(
      'An API key needs a provider and a key.',
    )
  })
})
