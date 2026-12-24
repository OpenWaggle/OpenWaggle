import { describe, expect, it, vi } from 'vitest'
import {
  asSender,
  channelsSentTo,
  fromMain,
  harness,
  invoke,
  OTHER_SESSION,
  popOut,
  popOutFakes,
  SESSION,
} from './session-pop-out.test-harness'

describe('Session pop-out', () => {
  it('pops a Session out at its branch and node, and tells every app window', async () => {
    const bounds = { x: 1476, y: 276, width: 420, height: 600 }
    harness.dependencies.placement.openingBounds.mockReturnValue(bounds)
    await expect(
      invoke('session-pop-out:open', fromMain(), {
        sessionId: SESSION,
        branchId: 'b',
        nodeId: 'n',
      }),
    ).resolves.toEqual({ sessionId: SESSION })

    expect(harness.shell.openPopOutWindow).toHaveBeenCalledExactlyOnceWith({
      sessionId: SESSION,
      branchId: 'b',
      nodeId: 'n',
      appIconPath: harness.dependencies.appIconPath,
      bounds,
      openLink: expect.any(Function),
      backgroundColor: '#141719',
    })
    const [opened] = popOutFakes()
    expect(harness.shell.guardEmbeddedFrames).toHaveBeenCalledExactlyOnceWith(opened?.webContents)
    expect(channelsSentTo(harness.main)).toEqual([
      ['session-pop-out:changed', { sessionId: SESSION }],
    ])
    expect(opened?.sent).toEqual([['session-pop-out:changed', { sessionId: SESSION }]])
    await expect(invoke('session-pop-out:get-state', fromMain())).resolves.toEqual({
      sessionId: SESSION,
    })
    await expect(
      invoke('session-pop-out:get-state', asSender(opened ?? harness.main)),
    ).resolves.toEqual({
      sessionId: SESSION,
    })
  })

  // The pop-out floats above other apps, so its links bring the app forward.
  // Decision 11: where the user leaves it is remembered until it closes, whatever closes it.
  it('remembers where the user leaves the pop-out until it closes', async () => {
    const stopTracking = vi.fn<() => void>()
    harness.dependencies.placement.track.mockReturnValue(stopTracking)
    const window = await popOut()
    expect(harness.dependencies.placement.track).toHaveBeenCalledExactlyOnceWith(window.window)

    window.requestClose()
    await vi.waitFor(() => expect(window.window.isDestroyed()).toBe(true))

    expect(stopTracking).toHaveBeenCalledOnce()
  })

  it('opens a Session link clicked in the pop-out in the main window, which comes forward', async () => {
    await popOut(SESSION)
    const openLink = harness.shell.openPopOutWindow.mock.calls[0]?.[0].openLink

    openLink?.('https://example.com/docs')
    expect(harness.dependencies.openLink).toHaveBeenLastCalledWith('https://example.com/docs')
    expect(harness.dependencies.revealMainWindow).not.toHaveBeenCalled()

    openLink?.(`openwaggle://session/${OTHER_SESSION}`)
    expect(harness.dependencies.openLink).toHaveBeenLastCalledWith(
      `openwaggle://session/${OTHER_SESSION}`,
    )
    expect(harness.dependencies.revealMainWindow).toHaveBeenCalledOnce()
  })

  // Decision 4 and "Details filled in" 1: the first becomes an ordinary row again.
  it('closes the first pop-out when a second Session pops out', async () => {
    await popOut(SESSION)
    await popOut(OTHER_SESSION)

    const [first, second] = popOutFakes()
    expect(first?.window.isDestroyed()).toBe(true)
    expect(second?.window.isDestroyed()).toBe(false)
    await expect(invoke('session-pop-out:get-state', fromMain())).resolves.toEqual({
      sessionId: OTHER_SESSION,
    })
    expect(channelsSentTo(harness.main).at(-1)).toEqual([
      'session-pop-out:changed',
      { sessionId: OTHER_SESSION },
    ])
  })

  it('brings the pop-out forward when its Session pops out again', async () => {
    await popOut(SESSION)
    await invoke('session-pop-out:open', fromMain(), { sessionId: SESSION })

    expect(harness.shell.openPopOutWindow).toHaveBeenCalledOnce()
    expect(harness.shell.focus).toHaveBeenCalledExactlyOnceWith(popOutFakes()[0]?.window)
  })

  // Drafts sent for an open pop-out would be dropped; the renderer keeps them.
  it('refuses drafts for the Session whose pop-out is open, and keeps the pop-out', async () => {
    const window = await popOut(SESSION)
    const drafts = {
      drafts: [
        { position: 'main', projectPath: null, input: 'late', attachments: [], wagglePreset: null },
      ],
      editedPending: false,
      previews: [],
    }

    await expect(
      invoke('session-pop-out:open', fromMain(), { sessionId: SESSION, drafts }),
    ).rejects.toThrow('already popped out')

    expect(window.window.isDestroyed()).toBe(false)
    expect(harness.controller.readDrafts({ sessionId: SESSION })).toBeNull()
  })

  // Return to app: a main window first, then the close, so the pop-out is never the last window,
  // which on Windows and Linux would quit the app.
  it('returns the Session to the main window on Return to app, which opens it there', async () => {
    const window = await popOut()
    harness.main.sent.length = 0
    harness.dependencies.revealMainWindow.mockImplementationOnce(() => {
      expect(window.window.isDestroyed()).toBe(false)
    })

    await expect(
      invoke('session-pop-out:return', asSender(window), {
        sessionId: SESSION,
        search: '?node=n',
        draftBranchSourceNodeId: 'n',
      }),
    ).resolves.toEqual({ sessionId: null })

    expect(window.window.isDestroyed()).toBe(true)
    expect(channelsSentTo(harness.main)).toEqual([
      ['app:main-window-navigation-requested', null],
      ['session-pop-out:changed', { sessionId: null }],
    ])
    expect(harness.dependencies.revealMainWindow).toHaveBeenCalledOnce()
    await expect(invoke('app:take-main-window-navigation-request', fromMain())).resolves.toEqual({
      kind: 'open-session',
      sessionId: SESSION,
      search: '?node=n',
      draftBranchSourceNodeId: 'n',
    })
  })

  it('gives the Session back to the main window that opens it, without asking it to navigate', async () => {
    await popOut()

    await expect(
      invoke('session-pop-out:take-back', fromMain(), { sessionId: SESSION }),
    ).resolves.toEqual({ sessionId: null })

    expect(popOutFakes()[0]?.window.isDestroyed()).toBe(true)
    expect(harness.dependencies.revealMainWindow).not.toHaveBeenCalled()
    await expect(invoke('app:take-main-window-navigation-request', fromMain())).resolves.toBe(null)
  })

  it('takes back nothing for a Session that is not popped out', async () => {
    await popOut()

    await expect(
      invoke('session-pop-out:take-back', fromMain(), { sessionId: OTHER_SESSION }),
    ).resolves.toEqual({ sessionId: SESSION })

    expect(popOutFakes()[0]?.window.isDestroyed()).toBe(false)
    expect(harness.dependencies.revealMainWindow).not.toHaveBeenCalled()
  })

  // Decision 6: its close button only closes it.
  it('tells every window when the pop-out is closed with its close button', async () => {
    await popOut()
    harness.main.sent.length = 0

    expect(popOutFakes()[0]?.requestClose()).toBe(false)

    await vi.waitFor(() => expect(popOutFakes()[0]?.window.isDestroyed()).toBe(true))
    expect(channelsSentTo(harness.main)).toEqual([['session-pop-out:changed', { sessionId: null }]])
    expect(harness.dependencies.revealMainWindow).not.toHaveBeenCalled()
  })

  // A pop-out whose Session is gone closes; the main window stays put.
  it('closes the pop-out its own page asks to close, and moves no window', async () => {
    const window = await popOut()
    harness.main.sent.length = 0

    await expect(
      invoke('session-pop-out:close', asSender(window), { sessionId: SESSION }),
    ).resolves.toEqual({ sessionId: null })

    expect(window.window.isDestroyed()).toBe(true)
    expect(channelsSentTo(harness.main)).toEqual([['session-pop-out:changed', { sessionId: null }]])
    expect(harness.dependencies.revealMainWindow).not.toHaveBeenCalled()
  })

  // Decision 7: a link to another Session opens in the main window and the pop-out stays.
  it('opens a location in the main window and keeps the pop-out', async () => {
    const window = await popOut()

    await invoke('session-pop-out:open-in-main-window', asSender(window), {
      kind: 'open-session',
      sessionId: OTHER_SESSION,
      search: '',
    })
    await invoke('session-pop-out:open-in-main-window', asSender(window), {
      kind: 'open-session',
      sessionId: OTHER_SESSION,
      search: '',
    })
    await invoke('session-pop-out:open-in-main-window', asSender(window), {
      kind: 'new-session',
      projectPath: '/projects/app',
    })

    expect(window.window.isDestroyed()).toBe(false)
    expect(harness.dependencies.revealMainWindow).toHaveBeenCalledTimes(3)
    // A repeat of the same request is asked once.
    await expect(invoke('app:take-main-window-navigation-request', fromMain())).resolves.toEqual({
      kind: 'open-session',
      sessionId: OTHER_SESSION,
      search: '',
    })
    await expect(invoke('app:take-main-window-navigation-request', fromMain())).resolves.toEqual({
      kind: 'new-session',
      projectPath: '/projects/app',
    })
    await expect(invoke('app:take-main-window-navigation-request', fromMain())).resolves.toBe(null)
  })
})
