import { describe, expect, it } from 'vitest'
import { fakeDesktopWindow } from './desktop-window.test-harness'
import {
  asSender,
  fromMain,
  harness,
  invoke,
  NO_DRAFTS,
  OTHER_SESSION,
  popOut,
  popOutFakes,
  SESSION,
} from './session-pop-out.test-harness'

describe('Session pop-out callers', () => {
  it.each([
    ['session-pop-out:open', { sessionId: '' }],
    ['session-pop-out:open', { sessionId: SESSION, branchId: 7 }],
    ['session-pop-out:open', { sessionId: SESSION, drafts: { drafts: 'text' } }],
    ['session-pop-out:take-back', {}],
  ])('refuses %s from the main window with %j', async (channel, request) => {
    await expect(invoke(channel, fromMain(), request)).rejects.toBeDefined()
    expect(harness.shell.openPopOutWindow).not.toHaveBeenCalled()
  })

  // `close`, like every channel, refuses an argument it cannot read.
  it.each([
    ['session-pop-out:return', { sessionId: SESSION, search: 'https://example.com/' }],
    ['session-pop-out:return', { sessionId: SESSION }],
    ['session-pop-out:close', {}],
    ['session-pop-out:close', { sessionId: 7 }],
    ['session-pop-out:read-drafts', {}],
    ['session-pop-out:sync-drafts', { sessionId: SESSION, final: true }],
    ['session-pop-out:open-in-main-window', { kind: 'location', href: '//example.com/x' }],
    ['session-pop-out:open-in-main-window', { kind: 'open-session', sessionId: SESSION }],
    ['session-pop-out:open-in-main-window', { href: '/settings' }],
    ['session-pop-out:open-in-main-window', {}],
  ])('refuses %s from the pop-out with %j', async (channel, request) => {
    const window = await popOut()

    await expect(invoke(channel, asSender(window), request)).rejects.toBeDefined()
    expect(window.window.isDestroyed()).toBe(false)
    expect(harness.dependencies.revealMainWindow).not.toHaveBeenCalled()
  })

  // The role main wrote decides; a page cannot claim another.
  describe('refuses a caller whose window role does not allow the channel', () => {
    const stranger = () => asSender(fakeDesktopWindow())
    const fromPopOutOf = async (sessionId: typeof SESSION) => asSender(await popOut(sessionId))
    const cases: readonly {
      readonly channel: string
      readonly sender: () => Promise<{ readonly sender: unknown }>
      readonly request?: unknown
    }[] = [
      { channel: 'session-pop-out:get-state', sender: async () => stranger() },
      {
        channel: 'session-pop-out:open',
        sender: async () => stranger(),
        request: { sessionId: SESSION },
      },
      {
        channel: 'session-pop-out:open',
        sender: () => fromPopOutOf(OTHER_SESSION),
        request: { sessionId: SESSION },
      },
      {
        channel: 'session-pop-out:return',
        sender: async () => fromMain(),
        request: { sessionId: SESSION, search: '' },
      },
      {
        channel: 'session-pop-out:return',
        sender: async () => stranger(),
        request: { sessionId: SESSION, search: '' },
      },
      {
        channel: 'session-pop-out:take-back',
        sender: () => fromPopOutOf(SESSION),
        request: { sessionId: SESSION },
      },
      {
        channel: 'session-pop-out:take-back',
        sender: async () => stranger(),
        request: { sessionId: SESSION },
      },
      {
        channel: 'session-pop-out:close',
        sender: async () => fromMain(),
        request: { sessionId: SESSION },
      },
      {
        channel: 'session-pop-out:close',
        sender: () => fromPopOutOf(OTHER_SESSION),
        request: { sessionId: SESSION },
      },
      {
        channel: 'session-pop-out:open-in-main-window',
        sender: async () => fromMain(),
        request: { kind: 'location', href: '/settings' },
      },
      {
        channel: 'session-pop-out:open-in-main-window',
        sender: async () => stranger(),
        request: { kind: 'location', href: '/settings' },
      },
      { channel: 'app:take-main-window-navigation-request', sender: () => fromPopOutOf(SESSION) },
      { channel: 'app:take-main-window-navigation-request', sender: async () => stranger() },
      {
        channel: 'session-pop-out:sync-drafts',
        sender: async () => fromMain(),
        request: { sessionId: SESSION, handover: NO_DRAFTS, final: false },
      },
      {
        channel: 'session-pop-out:sync-drafts',
        sender: () => fromPopOutOf(OTHER_SESSION),
        request: { sessionId: SESSION, handover: NO_DRAFTS, final: false },
      },
      // A page that is no app window at all.
      {
        channel: 'session-pop-out:sync-drafts',
        sender: async () => stranger(),
        request: { sessionId: SESSION, handover: NO_DRAFTS, final: false },
      },
      {
        channel: 'session-pop-out:read-drafts',
        sender: async () => stranger(),
        request: { sessionId: SESSION },
      },
      {
        channel: 'session-pop-out:read-drafts',
        sender: async () => fromMain(),
        request: { sessionId: SESSION },
      },
      {
        channel: 'session-pop-out:read-drafts',
        sender: () => fromPopOutOf(OTHER_SESSION),
        request: { sessionId: SESSION },
      },
      { channel: 'session-pop-out:take-returned-drafts', sender: () => fromPopOutOf(SESSION) },
      { channel: 'session-pop-out:take-returned-drafts', sender: async () => stranger() },
    ]
    it.each(cases)('$channel', async ({ channel, sender, request }) => {
      const event = await sender()
      const opened = harness.shell.openPopOutWindow.mock.calls.length

      await expect(invoke(channel, event, request)).rejects.toThrow(
        'is not available to this window',
      )

      expect(harness.shell.openPopOutWindow).toHaveBeenCalledTimes(opened)
      expect(popOutFakes().every((window) => !window.window.isDestroyed())).toBe(true)
      expect(harness.dependencies.revealMainWindow).not.toHaveBeenCalled()
    })
  })

  // A page that may not call the channel gets nothing decoded: no schema work for its argument. The
  // argument is a proxy that counts every look at it.
  it.each([
    ['session-pop-out:return', 'main'],
    ['session-pop-out:close', 'main'],
    ['session-pop-out:sync-drafts', 'main'],
    ['session-pop-out:read-drafts', 'main'],
    ['session-pop-out:open-in-main-window', 'main'],
    ['session-pop-out:open', 'pop-out'],
    ['session-pop-out:take-back', 'pop-out'],
    ['session-pop-out:take-returned-drafts', 'pop-out'],
  ])('checks the caller of %s before it reads the argument, from the %s', async (channel, from) => {
    const looks = { count: 0 }
    const argument = new Proxy(
      {},
      {
        get: () => {
          looks.count += 1
          return undefined
        },
        has: () => {
          looks.count += 1
          return false
        },
        ownKeys: () => {
          looks.count += 1
          return []
        },
      },
    )
    const wrong = from === 'main' ? fromMain() : asSender(await popOut(SESSION))

    await expect(invoke(channel, wrong, argument)).rejects.toThrow(
      'is not available to this window',
    )
    await expect(invoke(channel, asSender(fakeDesktopWindow()), argument)).rejects.toThrow(
      'is not available to this window',
    )
    expect(looks.count).toBe(0)
  })

  // A pop-out whose Session was taken back cannot return another Session in its name.
  it('refuses a return from a pop-out for a Session it does not show', async () => {
    const window = await popOut(SESSION)

    await expect(
      invoke('session-pop-out:return', asSender(window), { sessionId: OTHER_SESSION, search: '' }),
    ).rejects.toThrow('is not available to this window')
    expect(window.window.isDestroyed()).toBe(false)
  })
})
