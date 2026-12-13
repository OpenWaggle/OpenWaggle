import { isReturnedDraftsPastBoundsRefusal } from '@shared/domain/session-pop-out-refusals'
import { SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import type { SessionDraft, SessionDraftHandover } from '@shared/types/session-pop-out'
import { describe, expect, it } from 'vitest'
import {
  asSender,
  fromMain,
  harness,
  channelsSentTo,
  invoke,
  OTHER_SESSION,
  popOut,
  readReturned,
  SESSION,
  takeReturned,
} from './session-pop-out.test-harness'

function draftsWith(input: string) {
  const handover: SessionDraftHandover = {
    drafts: [{ position: 'main', projectPath: '/p', input, attachments: [], wagglePreset: null }],
    editedPending: false,
    previews: [],
  }
  return handover
}

/** A pop-out of the Session closes and gives `handover` back to the main window. */
async function returnedWith(handover: SessionDraftHandover) {
  const window = await popOut(SESSION, draftsWith('given'))
  harness.popOutDrafts = handover
  await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
}

const returnedFrom = (input: string) => returnedWith(draftsWith(input))

const IMAGE = {
  id: 'attachment-1',
  kind: 'image',
  name: 'shot.png',
  path: '/tmp/shot.png',
  mimeType: 'image/png',
  sizeBytes: 3,
  extractedText: '',
} as const

const PREVIEW = { attachmentId: IMAGE.id, mimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]) }

const RETURNED_EDIT = {
  followUpId: 'follow-up-1',
  holdId: 'hold-back',
  position: 'branch:b1',
  hostReferencedAttachmentIds: [],
}

function draftAt(position: string, input: string, attachments: SessionDraft['attachments'] = []) {
  const draft: SessionDraft = {
    position,
    projectPath: '/p',
    input,
    attachments,
    wagglePreset: null,
  }
  return draft
}

const handoverOf = (...drafts: SessionDraft[]) => ({ drafts, editedPending: false, previews: [] })

function openFromMain(drafts: SessionDraftHandover, filedReturnId?: number) {
  return invoke('session-pop-out:open', fromMain(), {
    sessionId: SESSION,
    drafts,
    ...(filedReturnId === undefined ? {} : { filedReturnId }),
  })
}

/*
 * The main window pops the Session out again with drafts of its own before it has filed the ones
 * the last pop-out gave back (a take that failed waits 1, 5 and 20 s to try again). Its drafts
 * replaced the returned ones, which were lost.
 */
describe('popping out again before the returned drafts are filed', () => {
  const returnedOnBranch = () =>
    returnedWith({ ...draftsWith('came back'), draftBranchSourceNodeId: 'node-back' })

  it('joins them with the main window’s own drafts, its own text first', async () => {
    await returnedFrom('came back')

    await openFromMain(draftsWith('typed in the main window'))

    expect(harness.controller.readDrafts({ sessionId: SESSION })).toEqual(
      draftsWith('typed in the main window\n\ncame back'),
    )
    await expect(readReturned()).resolves.toEqual([])
  })

  // Each part of the returned drafts the main window's own do not have: a draft at another place,
  // an attachment's preview (the main window had no bytes to send for the same image), and an
  // open Follow-up edit.
  it('keeps what only the returned drafts have, and an image both have once', async () => {
    await returnedWith({
      drafts: [draftAt('main', 'came back', [IMAGE]), draftAt('branch:b1', 'on the branch')],
      editedPending: false,
      followUpEdit: RETURNED_EDIT,
      previews: [PREVIEW],
    })

    await openFromMain({
      drafts: [draftAt('main', 'typed', [IMAGE])],
      editedPending: false,
      previews: [],
    })

    expect(harness.controller.readDrafts({ sessionId: SESSION })).toEqual({
      drafts: [
        draftAt('main', 'typed\n\ncame back', [IMAGE]),
        draftAt('branch:b1', 'on the branch'),
      ],
      editedPending: false,
      followUpEdit: RETURNED_EDIT,
      previews: [PREVIEW],
    })
  })

  // A pop-out on a draft branch ("Branch from message") gives back the message it starts from: the
  // main window opens that branch, and a composer keys the branch's draft by it.
  it('keeps the draft branch the returned drafts were written on', async () => {
    await returnedOnBranch()

    await openFromMain(draftsWith('typed in the main window'))

    expect(harness.controller.readDrafts({ sessionId: SESSION })).toEqual({
      ...draftsWith('typed in the main window\n\ncame back'),
      draftBranchSourceNodeId: 'node-back',
    })
  })

  it('keeps the main window’s draft branch over the returned one', async () => {
    await returnedOnBranch()

    await openFromMain({ ...draftsWith('typed'), draftBranchSourceNodeId: 'node-main' })

    expect(harness.controller.readDrafts({ sessionId: SESSION })?.draftBranchSourceNodeId).toBe(
      'node-main',
    )
  })

  it('takes only the main window’s drafts once it has filed that return', async () => {
    await returnedFrom('came back')
    const [waiting] = await readReturned()

    await openFromMain(draftsWith('came back, filed'), Reflect.get(Object(waiting), 'returnId'))

    expect(harness.controller.readDrafts({ sessionId: SESSION })).toEqual(
      draftsWith('came back, filed'),
    )
  })

  it('leaves them waiting, as they were, when the pop-out does not open', async () => {
    await returnedFrom('came back')
    const before = await readReturned()
    harness.shell.openPopOutWindow.mockImplementationOnce(() => {
      throw new Error('No window')
    })

    await expect(openFromMain(draftsWith('typed in the main window'))).rejects.toThrow()

    await expect(readReturned()).resolves.toEqual(before)
  })

  // Given back under a new return, they no longer matched the one the main window had read, and
  // its take of that return let none of them go.
  it('leaves the same return waiting when a pop-out with no drafts of its own does not open', async () => {
    await returnedFrom('came back')
    const before = await readReturned()
    harness.shell.openPopOutWindow.mockImplementationOnce(() => {
      throw new Error('No window')
    })

    await expect(
      invoke('session-pop-out:open', fromMain(), { sessionId: SESSION }),
    ).rejects.toThrow()

    await expect(readReturned()).resolves.toEqual(before)
  })
})

/*
 * The main window pops the Session out again with a Follow-up edit of its own while the returned
 * drafts hold another. Its own is kept, and the composer keeps one edit a Session, so no composer
 * would adopt the returned edit's parked hold: its queue would wait for the parked deadline.
 */
describe('a returned Follow-up edit the main window’s own replaces', () => {
  const MAIN_EDIT = { ...RETURNED_EDIT, followUpId: 'follow-up-2', holdId: 'hold-main' }
  const returnedEditing = () =>
    returnedWith({ ...draftsWith('came back'), followUpEdit: RETURNED_EDIT })

  it('ends its parked hold once the pop-out opens', async () => {
    await returnedEditing()

    await openFromMain({ ...draftsWith('typed'), followUpEdit: MAIN_EDIT })

    expect(harness.controller.readDrafts({ sessionId: SESSION })?.followUpEdit).toEqual(MAIN_EDIT)
    expect(harness.dependencies.releaseParkedFollowUpEditHolds).toHaveBeenCalledExactlyOnceWith(
      SESSION,
      'hold-back',
    )
  })

  it('keeps its parked hold when the pop-out does not open, as its drafts wait again', async () => {
    await returnedEditing()
    harness.shell.openPopOutWindow.mockImplementationOnce(() => {
      throw new Error('No window')
    })

    await expect(
      openFromMain({ ...draftsWith('typed'), followUpEdit: MAIN_EDIT }),
    ).rejects.toThrow()

    expect(harness.dependencies.releaseParkedFollowUpEditHolds).not.toHaveBeenCalled()
  })

  it('keeps its parked hold when the main window has no edit, for the pop-out to adopt', async () => {
    await returnedEditing()

    await openFromMain(draftsWith('typed'))

    expect(harness.dependencies.releaseParkedFollowUpEditHolds).not.toHaveBeenCalled()
  })
})

/*
 * Joined, the main window's drafts and the returned ones can be past a handover's bounds, which the
 * pop-out's page would refuse to read and to sync back. The Pop out is refused and the return waits
 * as it was, for the main window to file as it would have: kept apart, a second return of the
 * Session waited beside the one its pop-out gave back as it closed again.
 */
describe('returned drafts that would join past a handover’s bounds', () => {
  const HALF_TEXT = 'x'.repeat(SESSION_INPUT_LIMITS.persistedTextBytes / 2 + 1)
  /** Past half of one draft's attachments, each with its own id. */
  const images = (prefix: string) =>
    Array.from({ length: 33 }, (_, index) => ({ ...IMAGE, id: `${prefix}-${String(index)}` }))

  it.each([
    ['too much text at one place', draftAt('main', HALF_TEXT), draftAt('main', HALF_TEXT)],
    [
      'too many attachments in one draft',
      draftAt('main', 'typed', images('main')),
      draftAt('main', 'came back', images('back')),
    ],
  ])('refuse the Pop out with %s, and wait as they were', async (_what, given, back) => {
    await returnedWith({ ...handoverOf(back), followUpEdit: RETURNED_EDIT })
    const before = await readReturned()
    harness.shell.openPopOutWindow.mockClear()

    await expect(openFromMain(handoverOf(given))).rejects.toThrow('too large to move')

    expect(harness.shell.openPopOutWindow).not.toHaveBeenCalled()
    expect(harness.controller.state()).toEqual({ sessionId: null })
    await expect(readReturned()).resolves.toEqual(before)
    expect(harness.dependencies.releaseParkedFollowUpEditHolds).not.toHaveBeenCalled()
  })

  // The main window tells the user why: it reads the refusal's name as Electron passes it on.
  it('reach the main window as a refusal it can tell apart', async () => {
    await returnedWith(handoverOf(draftAt('main', HALF_TEXT)))

    const refusal: unknown = await openFromMain(handoverOf(draftAt('main', HALF_TEXT))).then(
      () => null,
      (error: unknown) => error,
    )

    const passedOn = `Error invoking remote method 'session-pop-out:open': ${String(refusal)}`
    expect(isReturnedDraftsPastBoundsRefusal(new Error(passedOn))).toBe(true)
  })

  // A Pop out first closes the pop-out another Session is in. A refused one leaves that open.
  it('leave the pop-out of another Session open and as it was', async () => {
    await returnedWith({ ...handoverOf(draftAt('main', HALF_TEXT)), followUpEdit: RETURNED_EDIT })
    const before = await readReturned()
    const other = await popOut(OTHER_SESSION, draftsWith('typed in the other'))
    harness.shell.openPopOutWindow.mockClear()
    harness.dependencies.parkFollowUpEditHolds.mockClear()

    await expect(openFromMain(handoverOf(draftAt('main', HALF_TEXT)))).rejects.toThrow(
      'too large to move',
    )

    expect(other.window.isDestroyed()).toBe(false)
    expect(channelsSentTo(other).map(([channel]) => channel)).not.toContain(
      'session-pop-out:drafts-requested',
    )
    expect(harness.controller.state()).toEqual({ sessionId: OTHER_SESSION })
    expect(harness.controller.readDrafts({ sessionId: OTHER_SESSION })).toEqual(
      draftsWith('typed in the other'),
    )
    expect(harness.shell.openPopOutWindow).not.toHaveBeenCalled()
    await expect(readReturned()).resolves.toEqual(before)
    expect(harness.dependencies.parkFollowUpEditHolds).not.toHaveBeenCalled()
    expect(harness.dependencies.releaseParkedFollowUpEditHolds).not.toHaveBeenCalled()
  })

  // Named as filed, the return's text is in the main window's drafts already: the check made
  // before another Session's pop-out closes joins it no more than the open does.
  it('open, closing another Session’s pop-out, once the main window names them as filed', async () => {
    await returnedWith(handoverOf(draftAt('main', HALF_TEXT)))
    const [waiting] = await readReturned()
    const other = await popOut(OTHER_SESSION, draftsWith('typed in the other'))
    harness.popOutDrafts = draftsWith('typed in the other')

    await openFromMain(
      handoverOf(draftAt('main', HALF_TEXT)),
      Reflect.get(Object(waiting), 'returnId'),
    )

    expect(other.window.isDestroyed()).toBe(true)
    expect(harness.controller.state()).toEqual({ sessionId: SESSION })
    expect(harness.controller.readDrafts({ sessionId: SESSION })).toEqual(
      handoverOf(draftAt('main', HALF_TEXT)),
    )
  })

  // A pop-out of the Session still closing gives its drafts back only once closed, after the
  // check made before a close: the join is refused then, before the store changes.
  it('refuse the drafts a closing pop-out of the Session gives back as it closes', async () => {
    const window = await popOut(SESSION, draftsWith('given'))
    harness.popOutDrafts = handoverOf(draftAt('main', HALF_TEXT))
    const closing = invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })
    harness.shell.openPopOutWindow.mockClear()

    await expect(openFromMain(handoverOf(draftAt('main', HALF_TEXT)))).rejects.toThrow(
      'too large to move',
    )

    await closing
    expect(harness.shell.openPopOutWindow).not.toHaveBeenCalled()
    expect(harness.controller.state()).toEqual({ sessionId: null })
    await expect(readReturned()).resolves.toEqual([
      expect.objectContaining({ handover: handoverOf(draftAt('main', HALF_TEXT)) }),
    ])
  })

  // Filed, they are the main window's: what it pops out next is all the Session's pop-out has, and
  // what that pop-out gives back is the one return of the Session that waits.
  it('leave one return of the Session once the main window files them', async () => {
    await returnedWith(handoverOf(draftAt('main', HALF_TEXT)))
    await expect(openFromMain(handoverOf(draftAt('main', HALF_TEXT)))).rejects.toThrow()
    await takeReturned()
    const window = await popOut(SESSION, handoverOf(draftAt('main', 'trimmed')))
    harness.popOutDrafts = handoverOf(draftAt('main', 'sent from the pop-out'))

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })

    await expect(readReturned()).resolves.toEqual([
      expect.objectContaining({ handover: handoverOf(draftAt('main', 'sent from the pop-out')) }),
    ])
  })
})
