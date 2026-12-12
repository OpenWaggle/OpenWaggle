import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  asSender,
  fromMain,
  harness,
  invoke,
  OTHER_SESSION,
  popOut,
  SESSION,
} from './session-pop-out.test-harness'

/*
 * A request for the main window does not outlive what it was for, so a main window opened much
 * later (a Dock click) opens the home screen, as the spec says.
 */
const take = () => invoke('app:take-main-window-navigation-request', fromMain())

afterEach(() => {
  vi.useRealTimers()
})

describe('requests for the main window', () => {
  it('drops a Return whose reveal threw; the pop-out stays', async () => {
    const window = await popOut(SESSION)
    harness.dependencies.revealMainWindow.mockImplementationOnce(() => {
      throw new Error('Could not open the main window')
    })

    await expect(
      invoke('session-pop-out:return', asSender(window), { sessionId: SESSION, search: '' }),
    ).rejects.toBeDefined()

    expect(window.window.isDestroyed()).toBe(false)
    await expect(take()).resolves.toBeNull()
  })

  // A request nothing else would drop, so only the reveal's failure drops it.
  it('drops a request for another Session whose reveal threw, and takes the next one asked', async () => {
    const window = await popOut(SESSION)
    const openOther = () =>
      invoke('session-pop-out:open-in-main-window', asSender(window), {
        kind: 'open-session',
        sessionId: OTHER_SESSION,
        search: '',
      })
    harness.dependencies.revealMainWindow.mockImplementationOnce(() => {
      throw new Error('Could not open the main window')
    })

    await expect(openOther()).rejects.toBeDefined()
    await expect(take()).resolves.toBeNull()

    await openOther()
    await expect(take()).resolves.toMatchObject({ sessionId: OTHER_SESSION })
  })

  it('drops a request to open the Session an open pop-out still shows, and keeps others', async () => {
    const window = await popOut(SESSION)
    for (const sessionId of [SESSION, OTHER_SESSION]) {
      await invoke('session-pop-out:open-in-main-window', asSender(window), {
        kind: 'open-session',
        sessionId,
        search: '',
      })
    }

    await expect(take()).resolves.toMatchObject({ sessionId: OTHER_SESSION })
    await expect(take()).resolves.toBeNull()
  })

  it('keeps a Return the main window pulls while the pop-out is still closing', async () => {
    vi.useFakeTimers()
    harness.pageAnswers = false
    const window = await popOut(SESSION)

    const returning = invoke('session-pop-out:return', asSender(window), {
      sessionId: SESSION,
      search: '?node=n',
    })
    await vi.advanceTimersByTimeAsync(100)
    expect(window.window.isDestroyed()).toBe(false)

    await expect(take()).resolves.toMatchObject({ kind: 'open-session', sessionId: SESSION })
    await vi.runAllTimersAsync()
    await returning
  })
})
