import { describe, expect, it, vi } from 'vitest'
import { startOAuth, submitCode } from '../provider-sign-in-flows'
import { recordingEnvironment, testOAuth } from './provider-sign-in.test-support'

const AUTH_URL = 'https://auth.test/oauth/authorize'

vi.mock('../../logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}))

describe('a sign-in whose browser callback wins over the paste field', () => {
  it('stops asking for a code and shows the sign-in as in progress', async () => {
    const browserFinished = Promise.withResolvers<void>()
    const pastePrompt = new AbortController()
    let pasted: Promise<string> | undefined
    // A browser sign-in that also offers to paste the code; the browser callback wins.
    const oauth = testOAuth(['openai-codex'], async (handlers) => {
      handlers.onAuthUrl(AUTH_URL, 'Open the link, or paste the code it shows.')
      pasted = handlers.onManualCodeInput(
        { message: 'Paste the authorization code' },
        pastePrompt.signal,
      )
      void pasted.catch(() => undefined)
      await browserFinished.promise
    })
    const { environment, statuses } = recordingEnvironment(oauth)
    const signIn = startOAuth('openai-codex', environment)
    await vi.waitFor(() => {
      expect(statuses.at(-1)).toMatchObject({ type: 'awaiting-code', prompt: expect.anything() })
    })

    pastePrompt.abort()

    await vi.waitFor(() => {
      expect(statuses.at(-1)).toEqual({ type: 'in-progress', provider: 'openai-codex' })
    })
    await expect(pasted).rejects.toThrow()
    // A code pasted after the callback goes nowhere.
    submitCode('openai-codex', 'late-code')
    browserFinished.resolve()
    await signIn
    expect(statuses.at(-1)).toEqual({ type: 'success', provider: 'openai-codex' })
  })
})
