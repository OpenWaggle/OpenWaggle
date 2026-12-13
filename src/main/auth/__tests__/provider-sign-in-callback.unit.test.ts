import { describe, expect, it, vi } from 'vitest'
import { startOAuth } from '../provider-sign-in-flows'
import { recordingEnvironment, testOAuth } from './provider-sign-in.test-support'

const RADIUS_AUTH_URL = 'https://radius.test/oauth/authorize'

vi.mock('../../logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}))

describe('a sign-in that finishes in the browser', () => {
  it('shows its instructions and sign-in link while it waits, and asks to open the page', async () => {
    const browserFinished = Promise.withResolvers<void>()
    // Radius's sign-in: a link and what to do with it, then the browser finishes it.
    const oauth = testOAuth(['radius'], async (handlers) => {
      handlers.onAuthUrl(RADIUS_AUTH_URL, 'Continue in your browser.')
      await browserFinished.promise
    })
    const { environment, statuses, openedPages } = recordingEnvironment(oauth)
    const flow = startOAuth('radius', environment)

    await vi.waitFor(() => {
      expect(statuses).toContainEqual({
        type: 'awaiting-code',
        provider: 'radius',
        authUrl: RADIUS_AUTH_URL,
        instructions: 'Continue in your browser.',
      })
    })
    expect(openedPages).toEqual([RADIUS_AUTH_URL])
    browserFinished.resolve()
    await flow
  })
})
