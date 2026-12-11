import { SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import type { SessionDraft, SessionDraftHandover } from '@shared/types/session-pop-out'
import { describe, expect, it } from 'vitest'
import {
  asSender,
  fromMain,
  harness,
  invoke,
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
 * pop-out's page would refuse to read and to sync back. The returned drafts wait apart instead, as
 * the same return, for the main window to file as it would have.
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
  ])('wait apart with %s', async (_what, given, back) => {
    await returnedWith(handoverOf(back))
    const before = await readReturned()

    await openFromMain(handoverOf(given))

    expect(harness.controller.readDrafts({ sessionId: SESSION })).toEqual(handoverOf(given))
    await expect(readReturned()).resolves.toEqual(before)
    await takeReturned()
    await expect(readReturned()).resolves.toEqual([])
  })

  it('wait as they were when the pop-out does not open', async () => {
    await returnedWith(handoverOf(draftAt('main', HALF_TEXT)))
    const before = await readReturned()
    harness.shell.openPopOutWindow.mockImplementationOnce(() => {
      throw new Error('No window')
    })

    await expect(openFromMain(handoverOf(draftAt('main', HALF_TEXT)))).rejects.toThrow()

    await expect(readReturned()).resolves.toEqual(before)
  })

  // Nothing of the pop-out's own waits, but the return set apart does, with its edit's parked hold.
  it('still wait when the pop-out closes with nothing of its own', async () => {
    await returnedWith({ ...handoverOf(draftAt('main', HALF_TEXT)), followUpEdit: RETURNED_EDIT })
    const window = await popOut(SESSION, handoverOf(draftAt('main', HALF_TEXT)))
    harness.popOutDrafts = handoverOf()

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })

    expect(harness.dependencies.releaseParkedFollowUpEditHolds).not.toHaveBeenCalled()
    await expect(readReturned()).resolves.toHaveLength(1)
  })

  it('wait before the drafts the pop-out gives back as it closes again', async () => {
    await returnedWith(handoverOf(draftAt('main', HALF_TEXT)))
    const [apart] = await readReturned()
    const window = await popOut(SESSION, handoverOf(draftAt('main', HALF_TEXT)))
    harness.popOutDrafts = handoverOf(draftAt('main', 'sent from the pop-out'))

    await invoke('session-pop-out:close', asSender(window), { sessionId: SESSION })

    const waiting = await readReturned()
    expect(waiting).toEqual([apart, expect.objectContaining({ sessionId: SESSION })])
    expect(Reflect.get(Object(waiting[1]), 'handover')).toEqual(
      handoverOf(draftAt('main', 'sent from the pop-out')),
    )
  })

  it('go with the Session when the user deletes it, and to New session when it is gone', async () => {
    await returnedWith(handoverOf(draftAt('main', HALF_TEXT)))
    await openFromMain(handoverOf(draftAt('main', HALF_TEXT)))
    await harness.controller.sessionDeleted(SESSION)
    const carried = { sessionId: SESSION, sessionRemoved: true }
    await expect(takeReturned()).resolves.toEqual([
      { ...carried, handover: handoverOf(draftAt('main', HALF_TEXT)) },
      { ...carried, handover: handoverOf(draftAt('main', HALF_TEXT)) },
    ])

    await returnedWith(handoverOf(draftAt('main', HALF_TEXT)))
    await openFromMain(handoverOf(draftAt('main', HALF_TEXT)))
    await harness.controller.discardSession(SESSION, 'delete')

    await expect(readReturned()).resolves.toEqual([])
  })
})
