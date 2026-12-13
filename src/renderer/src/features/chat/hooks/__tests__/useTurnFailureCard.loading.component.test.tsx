// @vitest-environment jsdom

import { SessionId } from '@shared/types/brand'
import type { UIMessage } from '@shared/types/chat-ui'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getHomeDirectory: () => '/Users/qa',
  }),
}))

/*
 * The card's code (the Host's redaction, the stored dismissals) loads the first time a window
 * shows a failure. Until it has, a restored failure must show no card rather than the raw provider
 * text, and a Run error this window received must still show at once, as it did before.
 */

const SESSION_ID = SessionId('session-failed')
const RAW = '503 Service Unavailable from /Users/qa/work/app: x-api-key: sk-livesecretkey1234567890'

const failedReply = {
  id: 'assistant-1',
  role: 'assistant',
  parts: [{ type: 'text', content: 'Partial' }],
  createdAt: new Date(2),
  metadata: { error: RAW },
} satisfies UIMessage

/** A copy of the hook whose code has not loaded yet, as in a window that has shown no failure. */
async function freshHook() {
  vi.resetModules()
  const { useTurnFailureCard } = await import('../useTurnFailureCard')
  return useTurnFailureCard
}

beforeEach(() => {
  localStorage.clear()
})

describe('the card before its code has loaded', () => {
  it('shows a restored failure only once redacted, never the raw text first', async () => {
    const useTurnFailureCard = await freshHook()

    const { result } = renderHook(() =>
      useTurnFailureCard(SESSION_ID, undefined, [failedReply], {}, true),
    )

    expect(result.current.error).toBeUndefined()
    await vi.waitFor(() => expect(result.current.error).toBeDefined())
    expect(result.current.error?.message).toContain('~/work/app')
    expect(result.current.error?.message).not.toMatch(/sk-livesecret|\/Users\/qa/)
  })

  it('shows a Run error this window received on the first render, and its Dismiss lands', async () => {
    const useTurnFailureCard = await freshHook()
    const live = new Error('Provider is temporarily unavailable')

    const { result } = renderHook(() => useTurnFailureCard(SESSION_ID, live, [], {}, true))

    expect(result.current.error).toBe(live)
    await act(async () => {
      result.current.dismiss()
      await vi.waitFor(() => expect(result.current.dismissedError).toBe(live.message))
    })
  })

  // A chunk that failed to load was never asked for again, so no restored failure showed a card.
  it('logs a failed load and loads again for the next view of a failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.resetModules()
    vi.doMock('../../lib/durable-turn-failure', () => {
      throw new Error('Failed to fetch dynamically imported module')
    })
    const { useTurnFailureCard } = await import('../useTurnFailureCard')
    const first = renderHook(() =>
      useTurnFailureCard(SESSION_ID, undefined, [failedReply], {}, true),
    )
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('The error card code did not load'),
      ),
    )
    expect(first.result.current.error).toBeUndefined()
    first.unmount()

    vi.doUnmock('../../lib/durable-turn-failure')
    const { result } = renderHook(() =>
      useTurnFailureCard(SESSION_ID, undefined, [failedReply], {}, true),
    )

    await vi.waitFor(() => expect(result.current.error).toBeDefined())
    expect(result.current.error?.message).not.toMatch(/sk-livesecret/)
    warn.mockRestore()
  })

  // Its Dismiss waited for the code, which never came: the card stayed and the button did nothing.
  it("hides a Run error's card at its Dismiss when the code does not load", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.resetModules()
    vi.doMock('../../lib/durable-turn-failure', () => {
      throw new Error('Failed to fetch dynamically imported module')
    })
    const { useTurnFailureCard } = await import('../useTurnFailureCard')
    const live = new Error('Provider is temporarily unavailable')
    const { result } = renderHook(() => useTurnFailureCard(SESSION_ID, live, [], {}, true))
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())

    act(() => result.current.dismiss())

    expect(result.current.error).toBe(live)
    expect(result.current.dismissedError).toBe(live.message)
    // The Dismiss asked for the code again, which did not load either.
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2))

    // Another view of a failure loads the code later: the card stays dismissed.
    vi.doUnmock('../../lib/durable-turn-failure')
    const restored = renderHook(() =>
      useTurnFailureCard(SESSION_ID, undefined, [failedReply], {}, true),
    )
    await vi.waitFor(() => expect(restored.result.current.error).toBeDefined())
    expect(result.current.dismissedError).toBe(live.message)
    warn.mockRestore()
  })
})
