import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  asSender,
  channelsSentTo,
  fromMain,
  harness,
  invoke,
  logged,
  OTHER_SESSION,
  popOut,
  SESSION,
  takeReturned,
} from './session-pop-out.test-harness'

/*
 * The controller's main-process callers (`session-pop-out-access.ts`) and its close paths: archive
 * and delete (decision 20), a notification click (decision 18), a give-back with what to show, and
 * closes that fail or wait.
 */
function draftsWith(input: string) {
  const handover: SessionDraftHandover = {
    drafts: [{ position: 'main', projectPath: '/p', input, attachments: [], wagglePreset: null }],
    editedPending: false,
    previews: [],
  }
  return handover
}

afterEach(() => {
  vi.useRealTimers()
})

describe('an archived or deleted popped-out Session', () => {
  it('closes its pop-out, which drops its drafts, and hands nothing to the main window', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    harness.popOutDrafts = draftsWith('latest')
    harness.main.sent.length = 0

    await harness.controller.discardSession(SESSION, 'delete')

    expect(channelsSentTo(window)).toContainEqual([
      'session-pop-out:drafts-requested',
      { sessionId: SESSION, discard: true },
    ])
    expect(window.window.isDestroyed()).toBe(true)
    // Its page drops the edit with the drafts; nothing is parked, and parked ones of it go.
    expect(harness.dependencies.parkFollowUpEditHolds).not.toHaveBeenCalled()
    expect(harness.dependencies.releaseParkedFollowUpEditHolds).toHaveBeenCalledWith(SESSION)
    expect(channelsSentTo(harness.main)).toEqual([['session-pop-out:changed', { sessionId: null }]])
    await expect(takeReturned()).resolves.toEqual([])
  })

  it('drops the drafts when a close was already under way', async () => {
    vi.useFakeTimers()
    harness.pageAnswers = false
    const window = await popOut(SESSION, draftsWith('given'))
    const closing = invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })

    const discarding = harness.controller.discardSession(SESSION, 'delete')
    await vi.advanceTimersByTimeAsync(1500)
    await Promise.all([closing, discarding])

    expect(window.window.isDestroyed()).toBe(true)
    await expect(takeReturned()).resolves.toEqual([])
  })

  // Decision 20: as the main window carries a removed Session's draft.
  it('hands the drafts of a Session deleted elsewhere back, to be carried to New session', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    harness.popOutDrafts = draftsWith('latest')

    await invoke('session-pop-out:close', asSender(window), {
      sessionId: SESSION,
      reason: 'session-gone',
    })

    expect(window.window.isDestroyed()).toBe(true)
    expect(channelsSentTo(window)).toContainEqual([
      'session-pop-out:drafts-requested',
      { sessionId: SESSION, discard: false },
    ])
    expect(harness.dependencies.parkFollowUpEditHolds).not.toHaveBeenCalled()
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('latest'), sessionRemoved: true },
    ])
  })

  it('closes on the Host deleted event: carried when deleted elsewhere', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    harness.popOutDrafts = draftsWith('latest')

    await harness.controller.sessionDeleted(SESSION)

    expect(window.window.isDestroyed()).toBe(true)
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('latest'), sessionRemoved: true },
    ])
  })

  // The window's channel marks the user's delete before the Host answers; its event may come first.
  it('drops the drafts when the user deleted it, whichever close comes first', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    harness.controller.expectUserRemoval(SESSION, 'delete')

    await harness.controller.sessionDeleted(SESSION)
    await harness.controller.discardSession(SESSION, 'delete')

    expect(window.window.isDestroyed()).toBe(true)
    expect(channelsSentTo(window)).toContainEqual([
      'session-pop-out:drafts-requested',
      { sessionId: SESSION, discard: true },
    ])
    await expect(takeReturned()).resolves.toEqual([])
  })

  it('carries again once the user delete was refused', async () => {
    await popOut(SESSION, draftsWith('given'))
    harness.popOutDrafts = draftsWith('latest')
    harness.controller.expectUserRemoval(SESSION, 'delete')
    harness.controller.settleUserRemoval(SESSION, 'delete')

    await harness.controller.sessionDeleted(SESSION)

    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('latest'), sessionRemoved: true },
    ])
  })

  it('leaves another Session popped out, and forgets drafts that waited for the main window', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    harness.popOutDrafts = draftsWith('latest')
    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
    const other = await popOut(OTHER_SESSION)

    await harness.controller.discardSession(SESSION, 'delete')

    expect(other.window.isDestroyed()).toBe(false)
    await expect(takeReturned()).resolves.toEqual([])
  })
})

describe('a notification click', () => {
  it('brings the pop-out forward for its own Session only', async () => {
    const window = await popOut(SESSION)

    expect(harness.controller.focusSession(OTHER_SESSION)).toBe(false)
    expect(harness.shell.focus).not.toHaveBeenCalled()
    expect(harness.controller.focusSession(SESSION)).toBe(true)
    expect(harness.shell.focus).toHaveBeenCalledExactlyOnceWith(window.window)
  })

  it('does not bring a closing pop-out forward', async () => {
    harness.pageAnswers = false
    vi.useFakeTimers()
    const window = await popOut(SESSION)
    window.requestClose()

    expect(harness.controller.focusSession(SESSION)).toBe(false)
    await vi.advanceTimersByTimeAsync(1500)
  })
})

describe('giving the Session back for something the pop-out cannot show', () => {
  it('asks the main window to show it once the Session is open', async () => {
    const window = await popOut(SESSION)

    await invoke('session-pop-out:return', asSender(window), {
      sessionId: SESSION,
      search: '?branch=b',
      reveal: { kind: 'turn-diff', turnId: 'turn-1', filePath: 'src/a.ts' },
    })

    await expect(invoke('app:take-main-window-navigation-request', fromMain())).resolves.toEqual({
      kind: 'open-session',
      sessionId: SESSION,
      search: '?branch=b',
      reveal: { kind: 'turn-diff', turnId: 'turn-1', filePath: 'src/a.ts' },
    })
    expect(harness.dependencies.revealMainWindow).toHaveBeenCalled()
  })
})

describe('closes that fail or wait', () => {
  // A throw must not leave a held window above every app.
  it('destroys the window even when parking its Follow-up edit holds throws', async () => {
    const window = await popOut(SESSION)
    harness.dependencies.parkFollowUpEditHolds.mockImplementationOnce(() => {
      throw new Error('lease store failed')
    })

    await expect(
      invoke('session-pop-out:close', asSender(window), { sessionId: SESSION }),
    ).resolves.toEqual({ sessionId: null })

    expect(window.window.isDestroyed()).toBe(true)
    await expect(invoke('session-pop-out:get-state', fromMain())).resolves.toEqual({
      sessionId: null,
    })
  })

  // The main window keeps its own copy when the open fails.
  it('keeps no drafts when the window does not open', async () => {
    harness.shell.openPopOutWindow.mockImplementationOnce(() => {
      throw new Error('no window')
    })

    await expect(popOut(SESSION, draftsWith('given'))).rejects.toThrow('no window')

    await expect(
      invoke('session-pop-out:read-drafts', asSender(await popOut(SESSION)), {
        sessionId: SESSION,
      }),
    ).resolves.toBeNull()
  })

  // The drafts wait for the next main window.
  it('keeps the drafts for the next main window when the main window has closed', async () => {
    const window = await popOut(SESSION)
    harness.popOutDrafts = draftsWith('latest')
    harness.main.close()

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })

    expect(window.window.isDestroyed()).toBe(true)
    const { registerMainWindow } = await import('../app-windows')
    const reopened = harness.main
    harness.main = (await import('./desktop-window.test-harness')).fakeDesktopWindow()
    harness.fakes.push(harness.main)
    registerMainWindow(harness.main.window)
    expect(reopened.window.isDestroyed()).toBe(true)
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('latest') },
    ])
  })

  // A renderer that crashes while it is asked ends the wait at once.
  it('stops waiting for the drafts when the page crashes during the wait', async () => {
    vi.useFakeTimers()
    harness.pageAnswers = false
    const window = await popOut(SESSION)
    const closing = invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
    await vi.advanceTimersByTimeAsync(0)

    window.crash()
    await vi.advanceTimersByTimeAsync(0)

    await expect(closing).resolves.toEqual({ sessionId: null })
    expect(window.window.isDestroyed()).toBe(true)
  })

  // Electron's `webContents` getter throws once the window is destroyed.
  it('hands the drafts back when the window is destroyed during the wait, as at Quit', async () => {
    vi.useFakeTimers()
    harness.pageAnswers = false
    const window = await popOut(SESSION)
    harness.popOutDrafts = draftsWith('synced')
    await invoke('session-pop-out:sync-drafts', asSender(window), {
      sessionId: SESSION,
      handover: draftsWith('synced'),
      final: false,
    })
    const closing = invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
    await vi.advanceTimersByTimeAsync(0)

    window.close()
    await vi.advanceTimersByTimeAsync(2_000)

    await expect(closing).resolves.toEqual({ sessionId: null })
    expect(harness.dependencies.parkFollowUpEditHolds).not.toHaveBeenCalled()
    expect(logged.warn).not.toHaveBeenCalled()
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('synced') },
    ])
  })

  // The controller's own check, behind the role check.
  it('drops a sync from a page that is not the open pop-out, or about another Session', async () => {
    const window = await popOut(SESSION)

    harness.controller.syncDrafts(harness.main.webContents.id, {
      sessionId: SESSION,
      handover: draftsWith('not the pop-out'),
      final: false,
    })
    harness.controller.syncDrafts(window.webContents.id, {
      sessionId: OTHER_SESSION,
      handover: draftsWith('another Session'),
      final: false,
    })

    expect(harness.controller.readDrafts({ sessionId: SESSION })).toBeNull()
    expect(harness.controller.readDrafts({ sessionId: OTHER_SESSION })).toBeNull()
  })
})
