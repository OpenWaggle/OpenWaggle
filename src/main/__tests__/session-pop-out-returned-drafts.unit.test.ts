import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { describe, expect, it } from 'vitest'
import {
  asSender,
  fromMain,
  harness,
  invoke,
  OTHER_SESSION,
  popOut,
  readReturned,
  SESSION,
  takeReturned,
} from './session-pop-out.test-harness'

/*
 * The main window takes returned drafts in two steps. It reads them, files them, and names what it
 * filed; only then does the main process let them go, and hand the parked Follow-up edit hold they
 * name to the page that took them.
 */
function draftsWith(input: string, holdId?: string) {
  const handover: SessionDraftHandover = {
    drafts: [{ position: 'main', projectPath: '/p', input, attachments: [], wagglePreset: null }],
    editedPending: false,
    previews: [],
    ...(holdId === undefined
      ? {}
      : {
          followUpEdit: {
            followUpId: 'follow-up-1',
            holdId,
            position: 'main',
            hostReferencedAttachmentIds: [],
          },
        }),
  }
  return handover
}

async function returnedFrom(input: string, holdId?: string) {
  const window = await popOut(SESSION, draftsWith('given'))
  harness.popOutDrafts = draftsWith(input, holdId)
  await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
  return window
}

/** What the last hand-over's page check says now. */
function handedOverToSamePage() {
  const samePage = harness.dependencies.handOverParkedFollowUpEditHolds.mock.lastCall?.[3]
  return samePage?.() ?? null
}

function idsOf(list: readonly unknown[]) {
  return list.map((each) => ({
    sessionId: Reflect.get(Object(each), 'sessionId'),
    returnId: Reflect.get(Object(each), 'returnId'),
  }))
}

describe('taking returned drafts', () => {
  it('keeps what the main window read until it names them filed', async () => {
    await returnedFrom('latest')

    const read = await readReturned()
    expect(read).toEqual([
      { sessionId: SESSION, returnId: expect.any(Number), handover: draftsWith('latest') },
    ])
    // The main window reloads before it names them: its next page reads them again.
    await expect(readReturned()).resolves.toEqual(read)

    await invoke('session-pop-out:take-returned-drafts', fromMain(), { filed: idsOf(read) })
    await expect(readReturned()).resolves.toEqual([])
  })

  it('lets go only of the return it was told about, not a later one of the same Session', async () => {
    await returnedFrom('first')
    const first = await readReturned()
    // The Session pops out and comes back again before the main window names the first.
    await returnedFrom('second')

    const waiting = await invoke('session-pop-out:take-returned-drafts', fromMain(), {
      filed: idsOf(first),
    })

    expect(waiting).toEqual([
      { sessionId: SESSION, returnId: expect.any(Number), handover: draftsWith('second') },
    ])
  })

  it('hands the parked hold the drafts name to the page that took them', async () => {
    const window = await returnedFrom('editing', 'hold-1')
    expect(harness.dependencies.parkFollowUpEditHolds).toHaveBeenCalledWith(window.webContents.id)
    expect(harness.dependencies.handOverParkedFollowUpEditHolds).not.toHaveBeenCalled()

    await takeReturned()

    expect(harness.dependencies.handOverParkedFollowUpEditHolds).toHaveBeenCalledExactlyOnceWith(
      harness.main.webContents.id,
      SESSION,
      'hold-1',
      expect.any(Function),
    )
    expect(handedOverToSamePage()).toBe(true)
  })

  // The naming is handled after the main window loaded another page, which has no draft to adopt
  // the hold, so the hold is not tied to it.
  it('tells the hand-over when the page that read the drafts is gone by their naming', async () => {
    await returnedFrom('editing', 'hold-1')
    const read = await readReturned()

    harness.pageLoads += 1
    await invoke('session-pop-out:take-returned-drafts', fromMain(), { filed: idsOf(read) })

    expect(harness.dependencies.handOverParkedFollowUpEditHolds).toHaveBeenCalledOnce()
    expect(handedOverToSamePage()).toBe(false)
  })

  it('names no hold when the drafts name none, so a parked one of the Session ends', async () => {
    await returnedFrom('typed')
    await takeReturned()
    expect(harness.dependencies.handOverParkedFollowUpEditHolds).toHaveBeenCalledExactlyOnceWith(
      harness.main.webContents.id,
      SESSION,
      undefined,
      expect.any(Function),
    )
  })

  // A Session's one waiting return goes to its pop-out as it pops out again, whose composer adopts
  // the edit's parked hold as it mounts: a naming of that return, late from the main window, takes
  // nothing and hands none of the Session's parked holds over.
  it('hands nothing over for a return a pop-out took since it was read', async () => {
    await returnedFrom('came back', 'hold-back')
    const read = await readReturned()
    await popOut(SESSION)

    await invoke('session-pop-out:take-returned-drafts', fromMain(), { filed: idsOf(read) })

    expect(harness.dependencies.handOverParkedFollowUpEditHolds).not.toHaveBeenCalled()
    expect(harness.controller.readDrafts({ sessionId: SESSION })).toEqual(
      draftsWith('came back', 'hold-back'),
    )
  })

  it('refuses a take that names more than it bounds, or a malformed one', async () => {
    await expect(
      invoke('session-pop-out:take-returned-drafts', fromMain(), {
        filed: [{ sessionId: SESSION, returnId: 0 }],
      }),
    ).rejects.toThrow()
    await expect(
      invoke('session-pop-out:take-returned-drafts', fromMain(), {
        filed: Array.from({ length: 257 }, () => ({ sessionId: SESSION, returnId: 1 })),
      }),
    ).rejects.toThrow()
    await expect(invoke('session-pop-out:take-returned-drafts', fromMain())).rejects.toThrow()
  })
})

/*
 * The main window filed a return's text and its Pop out names that return (`filedReturnId`): a
 * filing that failed past its text, or a naming that did not go through. The returned Follow-up
 * edit's hold stays parked, and only the main window's drafts can name it now.
 */
describe('popping out again after filing a returned edit’s text', () => {
  async function filedReturnId() {
    await returnedFrom('came back', 'hold-back')
    const [waiting] = await readReturned()
    return Reflect.get(Object(waiting), 'returnId')
  }

  it('ends its parked hold once a pop-out with no drafts opens', async () => {
    const returnId = await filedReturnId()

    await invoke('session-pop-out:open', fromMain(), {
      sessionId: SESSION,
      filedReturnId: returnId,
    })

    expect(harness.controller.readDrafts({ sessionId: SESSION })).toBeNull()
    expect(harness.dependencies.releaseParkedFollowUpEditHolds).toHaveBeenCalledExactlyOnceWith(
      SESSION,
      'hold-back',
    )
  })

  it.each([
    ['ends it when the main window’s drafts name none', undefined, 1],
    ['keeps it when they name it, for the pop-out to adopt', 'hold-back', 0],
  ])('%s', async (_what, holdId, released) => {
    const returnId = await filedReturnId()

    await invoke('session-pop-out:open', fromMain(), {
      sessionId: SESSION,
      drafts: draftsWith('came back, filed', holdId),
      filedReturnId: returnId,
    })

    expect(harness.dependencies.releaseParkedFollowUpEditHolds).toHaveBeenCalledTimes(released)
  })

  it('keeps it, with the return, when the pop-out does not open', async () => {
    const returnId = await filedReturnId()
    const before = await readReturned()
    harness.shell.openPopOutWindow.mockImplementationOnce(() => {
      throw new Error('No window')
    })

    await expect(
      invoke('session-pop-out:open', fromMain(), { sessionId: SESSION, filedReturnId: returnId }),
    ).rejects.toThrow()

    expect(harness.dependencies.releaseParkedFollowUpEditHolds).not.toHaveBeenCalled()
    await expect(readReturned()).resolves.toEqual(before)
  })
})

describe('a draft sync from a window being destroyed', () => {
  it('is matched by the page id kept at open, not read from the destroyed window', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    window.destroyWindowOnly()

    // The channel refuses a page whose window is gone; the controller itself must not throw.
    expect(() =>
      harness.controller.syncDrafts(window.webContents.id, {
        sessionId: SESSION,
        handover: draftsWith('typed last'),
        final: false,
      }),
    ).not.toThrow()
    expect(harness.controller.readDrafts({ sessionId: SESSION })).toEqual(draftsWith('typed last'))
  })

  it('is dropped once another pop-out is open', async () => {
    const first = await popOut(SESSION, draftsWith('given'))
    harness.popOutDrafts = draftsWith('given')
    const second = await popOut(OTHER_SESSION, draftsWith('other'))
    expect(first.window.isDestroyed()).toBe(true)

    await invoke('session-pop-out:sync-drafts', asSender(first), {
      sessionId: SESSION,
      handover: draftsWith('late'),
      final: false,
    }).catch(() => undefined)

    await expect(takeReturned()).resolves.toEqual([
      { sessionId: SESSION, handover: draftsWith('given') },
    ])
    expect(second.window.isDestroyed()).toBe(false)
  })
})
