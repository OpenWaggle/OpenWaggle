import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  asSender,
  channelsSentTo,
  fromMain,
  harness,
  invoke,
  NO_DRAFTS,
  OTHER_SESSION,
  popOut,
  SESSION,
  startQuitting,
  startUpdateQuit,
  takeReturned,
} from './session-pop-out.test-harness'
import { UPDATE_QUIT_GRACE_MS } from '../session-pop-out'

const IMAGE = {
  id: 'attachment-1',
  kind: 'image',
  name: 'shot.png',
  path: '/tmp/shot.png',
  mimeType: 'image/png',
  sizeBytes: 3,
  extractedText: '',
} as const

function draftsWith(input: string, attachments: readonly (typeof IMAGE)[] = []) {
  const handover: SessionDraftHandover = {
    drafts: [{ position: 'main', projectPath: '/p', input, attachments, wagglePreset: null }],
    editedPending: false,
    previews: [],
  }
  return handover
}

const PREVIEW = { attachmentId: IMAGE.id, mimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]) }

afterEach(() => {
  vi.useRealTimers()
})

describe('closing the Session pop-out', () => {
  // Spec flow 4 and decision 6: the close button keeps the draft.
  it('holds its close while the page gives its drafts, then hands them to the main window', async () => {
    const window = await popOut(SESSION, draftsWith('first'))
    harness.popOutDrafts = draftsWith('latest')
    harness.main.sent.length = 0

    expect(window.requestClose()).toBe(false)

    expect(window.window.isDestroyed()).toBe(false)
    expect(channelsSentTo(window).at(-1)).toEqual([
      'session-pop-out:drafts-requested',
      { sessionId: SESSION, discard: false },
    ])
    await vi.waitFor(() => expect(window.window.isDestroyed()).toBe(true))
    // The main window hears drafts are waiting before it hears the Session came back.
    expect(channelsSentTo(harness.main)).toEqual([
      ['session-pop-out:drafts-returned', null],
      ['session-pop-out:changed', { sessionId: null }],
    ])
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('latest') },
    ])
    await expect(takeReturned()).resolves.toEqual([])
  })

  // A page that hangs is still found, and destroyed after a bounded wait.
  it('keeps a closing pop-out registered, and destroys it when its page does not answer', async () => {
    vi.useFakeTimers()
    harness.pageAnswers = false
    const window = await popOut(SESSION)
    await invoke('session-pop-out:sync-drafts', asSender(window), {
      sessionId: SESSION,
      handover: draftsWith('synced'),
      final: false,
    })

    const closing = invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
    await vi.advanceTimersByTimeAsync(1000)

    expect(window.window.isDestroyed()).toBe(false)
    await expect(invoke('session-pop-out:get-state', asSender(window))).resolves.toEqual({
      sessionId: SESSION,
    })

    await vi.advanceTimersByTimeAsync(500)

    await expect(closing).resolves.toEqual({ sessionId: null })
    expect(window.window.isDestroyed()).toBe(true)
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('synced') },
    ])
  })

  // The page reloads while the close waits; the request it was sent is gone with it. What its last
  // moments flushed is kept, and the close ends at the bound.
  it('closes at the bound when its page reloads during the wait, with what the page flushed', async () => {
    vi.useFakeTimers()
    harness.pageAnswers = false
    const window = await popOut(SESSION, draftsWith('first'))

    const closing = invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
    await vi.advanceTimersByTimeAsync(200)
    // The old page's `pagehide` flush, then the reload; the new page never sees the request.
    await invoke('session-pop-out:sync-drafts', asSender(window), {
      sessionId: SESSION,
      handover: draftsWith('flushed as it went'),
      final: false,
    })
    window.reload()
    await vi.advanceTimersByTimeAsync(1000)
    expect(window.window.isDestroyed()).toBe(false)

    await vi.advanceTimersByTimeAsync(300)
    await expect(closing).resolves.toEqual({ sessionId: null })
    expect(window.window.isDestroyed()).toBe(true)
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('flushed as it went') },
    ])
  })

  // A held close would cancel Quit, as it did for Browser preview popups.
  it('closes at once once the app is quitting, so Quit is not cancelled', async () => {
    const window = await popOut(SESSION)
    startQuitting()

    expect(window.requestClose()).toBe(true)

    expect(window.window.isDestroyed()).toBe(true)
    expect(channelsSentTo(window).map(([channel]) => channel)).not.toContain(
      'session-pop-out:drafts-requested',
    )
    await expect(invoke('session-pop-out:get-state', fromMain())).resolves.toEqual({
      sessionId: null,
    })
  })

  // An update's install closes every window before `before-quit` comes.
  it('closes at once when an update installs, so the install is not stopped', async () => {
    const window = await popOut(SESSION)
    startUpdateQuit()

    expect(window.requestClose()).toBe(true)

    expect(window.window.isDestroyed()).toBe(true)
    expect(channelsSentTo(window).map(([channel]) => channel)).not.toContain(
      'session-pop-out:drafts-requested',
    )
  })

  // An install that failed after the windows closed leaves the app running.
  it('holds its close again once an update quit did not reach a quit in time', async () => {
    vi.useFakeTimers()
    try {
      const first = await popOut(SESSION)
      startUpdateQuit()
      expect(first.requestClose()).toBe(true)

      await vi.advanceTimersByTimeAsync(UPDATE_QUIT_GRACE_MS)
      const second = await popOut(SESSION)
      expect(second.requestClose()).toBe(false)

      // An install that does quit stays quitting past the grace.
      startUpdateQuit()
      startQuitting()
      await vi.advanceTimersByTimeAsync(UPDATE_QUIT_GRACE_MS)
      expect(second.requestClose()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  // A shutdown that failed keeps the app open, and the quit is over.
  it('holds its close again once a quit did not finish', async () => {
    const window = await popOut(SESSION)
    startQuitting()
    harness.controller.quitCancelled()

    expect(window.requestClose()).toBe(false)
    await vi.waitFor(() => expect(window.window.isDestroyed()).toBe(true))
    expect(channelsSentTo(window).map(([channel]) => channel)).toContain(
      'session-pop-out:drafts-requested',
    )
  })

  it('closes at once when its renderer is gone, with nobody left to give the drafts', async () => {
    const window = await popOut(SESSION)
    window.crash()

    expect(window.requestClose()).toBe(true)
    expect(window.window.isDestroyed()).toBe(true)
  })

  // A crashed page loaded again can give its drafts again.
  it('holds its close again once its crashed page has loaded again', async () => {
    const window = await popOut(SESSION)
    window.crash()
    window.reload()

    expect(window.requestClose()).toBe(false)
    await vi.waitFor(() => expect(window.window.isDestroyed()).toBe(true))
  })

  // The edit's hold outlives the pop-out's page, and waits for a composer to adopt it, in a main
  // window that may be closed or still loading.
  it('parks the Follow-up edit holds of a closing pop-out before its page goes', async () => {
    const window = await popOut(SESSION)
    harness.dependencies.parkFollowUpEditHolds.mockImplementationOnce(() => {
      expect(window.window.isDestroyed()).toBe(false)
    })

    await invoke('session-pop-out:take-back', fromMain(), { sessionId: SESSION })

    expect(harness.dependencies.parkFollowUpEditHolds).toHaveBeenCalledExactlyOnceWith(
      window.webContents.id,
    )
    expect(window.window.isDestroyed()).toBe(true)
  })

  // The request for the final drafts threw, and nothing was parked or returned.
  it('parks the holds and returns the synced drafts when the request cannot reach the page', async () => {
    const window = await popOut(SESSION, draftsWith('synced'))
    harness.frameGone = true

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })

    expect(harness.dependencies.parkFollowUpEditHolds).toHaveBeenCalledExactlyOnceWith(
      window.webContents.id,
    )
    expect(window.window.isDestroyed()).toBe(true)
    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('synced') },
    ])
  })

  it('parks the holds when no main window is open to take the drafts', async () => {
    const window = await popOut(SESSION)
    harness.main.close()

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })

    expect(harness.dependencies.parkFollowUpEditHolds).toHaveBeenCalledExactlyOnceWith(
      window.webContents.id,
    )
  })

  // A closing pop-out's late message does not reach the next one's drafts.
  it('drops drafts from a pop-out that is no longer the open one', async () => {
    const first = await popOut(SESSION)
    await popOut(OTHER_SESSION)

    await expect(
      invoke('session-pop-out:sync-drafts', asSender(first), {
        sessionId: SESSION,
        handover: draftsWith('late'),
        final: false,
      }),
    ).rejects.toThrow('is not available to this window')
    await expect(takeReturned()).resolves.toEqual([])
  })
})

describe('the drafts of a popped-out Session', () => {
  it('go to the pop-out, which reads the latest at every start', async () => {
    const window = await popOut(SESSION, draftsWith('from the main window'))

    await expect(
      invoke('session-pop-out:read-drafts', asSender(window), { sessionId: SESSION }),
    ).resolves.toEqual(draftsWith('from the main window'))

    await invoke('session-pop-out:sync-drafts', asSender(window), {
      sessionId: SESSION,
      handover: draftsWith('typed in the pop-out'),
      final: false,
    })

    await expect(
      invoke('session-pop-out:read-drafts', asSender(window), { sessionId: SESSION }),
    ).resolves.toEqual(draftsWith('typed in the pop-out'))
    await expect(takeReturned()).resolves.toEqual([])
  })

  // An image's bytes cross once; later syncs carry text only.
  it('keep an image preview sent once, until no draft names its attachment', async () => {
    const window = await popOut(SESSION, { ...draftsWith('look', [IMAGE]), previews: [PREVIEW] })
    const sync = (handover: SessionDraftHandover) =>
      invoke('session-pop-out:sync-drafts', asSender(window), {
        sessionId: SESSION,
        handover,
        final: false,
      })
    const read = () =>
      invoke('session-pop-out:read-drafts', asSender(window), { sessionId: SESSION })

    await sync(draftsWith('look at this', [IMAGE]))
    await expect(read()).resolves.toEqual({
      ...draftsWith('look at this', [IMAGE]),
      previews: [PREVIEW],
    })

    await sync(draftsWith('no image now'))
    await expect(read()).resolves.toEqual(draftsWith('no image now'))
  })

  it('that came back and were not taken yet go with the Session when it pops out again', async () => {
    harness.popOutDrafts = draftsWith('kept')
    await popOut(SESSION)
    await invoke('session-pop-out:take-back', fromMain(), { sessionId: SESSION })

    const window = await popOut(SESSION)

    await expect(
      invoke('session-pop-out:read-drafts', asSender(window), { sessionId: SESSION }),
    ).resolves.toEqual(draftsWith('kept'))
    await expect(takeReturned()).resolves.toEqual([])
  })

  it('are not kept when there is nothing unsent', async () => {
    const window = await popOut(SESSION, draftsWith('text'))
    await invoke('session-pop-out:sync-drafts', asSender(window), {
      sessionId: SESSION,
      handover: NO_DRAFTS,
      final: false,
    })

    await expect(
      invoke('session-pop-out:read-drafts', asSender(window), { sessionId: SESSION }),
    ).resolves.toBeNull()
  })
})
