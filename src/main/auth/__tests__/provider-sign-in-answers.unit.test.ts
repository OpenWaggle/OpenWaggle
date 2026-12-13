import type { OAuthFlowStatus } from '@shared/types/auth'
import { describe, expect, it, vi } from 'vitest'
import {
  AUTH_URL,
  call,
  clearEvents,
  expectEveryEventDecodes,
  login,
  logout,
  recordHostEventsPerTest,
  signInAwaitingCode,
  statuses,
} from './provider-sign-in-host.test-support'

recordHostEventsPerTest()

// Answering, cancelling and leaving a sign-in the Session Host runs (ADR 0079).
describe('answers to a provider sign-in in the Session Host', () => {
  it('sends a choice and a failure as events the desktop app decodes', async () => {
    login.steps = async (handlers) => {
      await handlers.onSelect({
        message: 'Choose an organization',
        options: [{ id: 'org-1', label: 'Example' }],
      })
      throw new Error('The provider refused the sign-in.')
    }
    const signIn = call('auth:start-oauth', ['openai-codex'])
    await vi.waitFor(() => expect(statuses().at(-1)?.type).toBe('awaiting-selection'))
    await call('auth:submit-code', ['openai-codex', 'org-1'])

    await expect(signIn).rejects.toThrow('The provider refused the sign-in.')
    expect(statuses()).toEqual([
      { type: 'in-progress', provider: 'openai-codex' },
      {
        type: 'awaiting-selection',
        provider: 'openai-codex',
        selection: {
          message: 'Choose an organization',
          options: [{ id: 'org-1', label: 'Example' }],
        },
      },
      { type: 'in-progress', provider: 'openai-codex' },
      { type: 'error', provider: 'openai-codex', message: 'The provider refused the sign-in.' },
    ] satisfies OAuthFlowStatus[])
    expectEveryEventDecodes()
  })

  it('keeps the credential when the caller went away but Pi still finished', async () => {
    login.steps = async (handlers) => {
      handlers.onAuthUrl(AUTH_URL)
      // Pi's callback server had the browser's answer already and saves the credential.
      await new Promise<void>((resolve) =>
        handlers.signal.addEventListener('abort', () => resolve()),
      )
    }
    const caller = new AbortController()
    const signIn = call('auth:start-oauth', ['openai-codex'], caller.signal)
    await vi.waitFor(() => expect(statuses().at(-1)?.type).toBe('awaiting-code'))

    caller.abort(new Error('Local Session client disconnected.'))

    await expect(signIn).rejects.toThrow('disconnected')
    await vi.waitFor(() =>
      expect(statuses().at(-1)).toEqual({ type: 'success', provider: 'openai-codex' }),
    )
    expect(logout).not.toHaveBeenCalled()
  })

  it('cancels a sign-in waiting for a pasted code, so a new one can start', async () => {
    const { signIn } = await signInAwaitingCode()

    await call('auth:cancel-oauth', ['openai-codex'])

    await signIn
    expect(logout).toHaveBeenCalledWith('openai-codex')
    expect(statuses().at(-1)).toEqual({ type: 'idle' })
    login.steps = async () => undefined
    await expect(call('auth:start-oauth', ['openai-codex'])).resolves.toBeUndefined()
    expect(statuses().at(-1)).toEqual({ type: 'success', provider: 'openai-codex' })
  })

  it('hands a pasted code to the sign-in and stops asking for it', async () => {
    const finish = Promise.withResolvers<void>()
    const answers: string[] = []
    login.steps = async (handlers) => {
      answers.push(await handlers.onManualCodeInput({ message: 'Paste the code' }))
      await finish.promise
    }
    const signIn = call('auth:start-oauth', ['openai-codex'])
    await vi.waitFor(() => expect(statuses().at(-1)?.type).toBe('awaiting-code'))

    await call('auth:submit-code', ['openai-codex', 'code-123'])
    await vi.waitFor(() => expect(answers).toEqual(['code-123']))
    clearEvents()
    // A window opened now shows the sign-in in progress, not the answered prompt.
    await call('auth:get-account-infos', [['openai-codex']])

    expect(statuses()).toEqual([{ type: 'in-progress', provider: 'openai-codex' }])
    finish.resolve()
    await signIn
  })

  it('refuses an answer that is not text', async () => {
    const { signIn, answers } = await signInAwaitingCode()

    await expect(call('auth:submit-code', ['openai-codex', 42])).rejects.toThrow(
      'A sign-in answer must be text.',
    )

    expect(answers).toEqual([])
    await call('auth:cancel-oauth', ['openai-codex'])
    await signIn
  })
})
