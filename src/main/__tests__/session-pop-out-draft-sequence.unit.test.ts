import { SESSION_INPUT_LIMITS } from '@shared/session-input-limits'
import type { SessionDraftHandover } from '@shared/types/session-pop-out'
import { beforeEach, describe, expect, it } from 'vitest'
import { FollowUpEditHoldWindowLeases } from '../ipc/follow-up-edit-hold-window-leases'
import {
  asSender,
  fromMain,
  harness,
  invoke,
  popOutFakes,
  SESSION,
} from './session-pop-out.test-harness'

/*
 * A Session pops out, comes back, and pops out again before the main window filed what came back,
 * then comes back once more and is filed, over the real Follow-up edit leases and a Host that knows
 * which holds are live. The main window keeps the renderer's contract: it files a return's text
 * once (`filedReturnIds`) after its own, names what it filed, and a Pop out names one filed but not
 * named (`filedReturnId`). A returned edit it files replaces one it has open, whose hold stays live
 * until a composer with no edit adopts it (`useAdoptHeldQueuedMessageEdit`).
 */

const holdOf = (holdId: string) => ({
  sessionId: SESSION,
  followUpId: `follow-up-${holdId}`,
  holdId,
})

/** The Session's drafts: one at the main place, its pieces of text joined, and an edit's hold. */
function handoverOf(pieces: readonly string[], holdId?: string) {
  const input = pieces.join('\n\n')
  const draft = { position: 'main', projectPath: '/p', input, attachments: [], wagglePreset: null }
  const edit = (id: string) => ({ followUpId: holdOf(id).followUpId, holdId: id, position: 'main' })
  const handover: SessionDraftHandover = {
    drafts: pieces.length === 0 ? [] : [draft],
    editedPending: false,
    previews: [],
    ...(holdId === undefined
      ? {}
      : { followUpEdit: { ...edit(holdId), hostReferencedAttachmentIds: [] } }),
  }
  return handover
}

const piecesOf = (handover: SessionDraftHandover | null) =>
  handover?.drafts.flatMap((draft) => draft.input.split('\n\n')) ?? []

interface Composer {
  pieces: string[]
  /** The hold of the Follow-up edit it shows. */
  edit: string | undefined
}

/** How the main window's filing of a return goes. */
type Filing = 'whole' | 'past its text' | 'whole, its naming lost'

function world() {
  /** The holds the Host has live: begun, and neither saved nor released. */
  const live = new Set<string>()
  const released: string[] = []
  const renewed: string[] = []
  const gone = new Map<number, () => void>()
  const leases = new FollowUpEditHoldWindowLeases({
    renew: async (hold) => {
      renewed.push(hold.holdId)
      return live.has(hold.holdId)
    },
    release: async (hold) => {
      released.push(hold.holdId)
      live.delete(hold.holdId)
    },
    watchWindow: (windowId, onGone) => gone.set(windowId, onGone),
    repeat: () => () => undefined,
  })
  const deps = harness.dependencies
  deps.parkFollowUpEditHolds.mockImplementation((id) => leases.park(id))
  deps.releaseParkedFollowUpEditHolds.mockImplementation((sessionId, holdId) => {
    void leases.releaseParked(sessionId, holdId)
  })
  deps.handOverParkedFollowUpEditHolds.mockImplementation((to, sessionId, holdId, samePage) => {
    void leases.handOverParked(to, sessionId, holdId, samePage)
  })
  const mainId = harness.main.webContents.id
  const main: Composer & { filed: Set<number>; unnamed: number[]; textFiled: number | undefined } =
    { pieces: [], edit: undefined, filed: new Set(), unnamed: [], textFiled: undefined }
  let popOut: (Composer & { readonly id: number }) | null = null
  /** Edits a filed return's edit took the place of: live, and shown by no composer yet. */
  const replaced: string[] = []

  async function adopt(windowId: number, holdId: string | undefined) {
    if (holdId === undefined) return undefined
    return (await leases.adopt(windowId, holdOf(holdId), () => true)) ? holdId : undefined
  }

  /** A composer with no edit open adopts a replaced edit's hold, which its window then renews. */
  async function adoptReplaced(composer: Composer, windowId: number) {
    if (composer.edit !== undefined) return
    composer.edit = await adopt(windowId, replaced.shift())
  }

  /** The user begins a Follow-up edit in a window: the Host holds it, and that page renews it. */
  function beginEdit(composer: Composer, windowId: number, holdId: string) {
    live.add(holdId)
    leases.track(windowId, holdOf(holdId))
    composer.edit = holdId
  }

  /** The user saves the edit: the Host ends the hold, and no window renews it. */
  async function saveEdit(composer: Composer, windowId: number) {
    if (composer.edit === undefined) return
    live.delete(composer.edit)
    leases.forget(composer.edit)
    composer.edit = undefined
    await adoptReplaced(composer, windowId)
  }

  /** Pop out from the main window, which gives up everything it holds for the Session. */
  async function popOutFromMain() {
    const given =
      main.pieces.length > 0 || main.edit !== undefined
        ? handoverOf(main.pieces, main.edit)
        : undefined
    const filedReturnId = main.unnamed[0] ?? main.textFiled
    await invoke('session-pop-out:open', fromMain(), {
      sessionId: SESSION,
      ...(given === undefined ? {} : { drafts: given }),
      ...(filedReturnId === undefined ? {} : { filedReturnId }),
    })
    main.pieces = []
    main.edit = undefined
    const id = popOutFakes().at(-1)?.webContents.id ?? -1
    const read = harness.controller.readDrafts({ sessionId: SESSION })
    popOut = { id, pieces: piecesOf(read), edit: await adopt(id, read?.followUpEdit?.holdId) }
    await adoptReplaced(popOut, id)
    return popOut
  }

  async function closePopOut() {
    const open = popOutFakes().at(-1)
    if (open === undefined || popOut === null) throw new Error('No pop-out is open.')
    harness.popOutDrafts = handoverOf(popOut.pieces, popOut.edit)
    await invoke('session-pop-out:close', asSender(open), { sessionId: SESSION })
    gone.get(popOut.id)?.()
    popOut = null
  }

  async function take(filed: readonly number[]) {
    const list = await invoke('session-pop-out:take-returned-drafts', fromMain(), {
      filed: filed.map((returnId) => ({ sessionId: SESSION, returnId })),
    })
    return Array.isArray(list) ? list.map((each) => Object(each)) : []
  }

  /** The main window takes what waits, files it, then names it, as `takeAndFile` does. */
  async function file(filing: Filing = 'whole') {
    const waiting = await take(main.unnamed)
    main.unnamed = []
    main.textFiled = undefined
    const filedNow: number[] = []
    for (const each of waiting) {
      const returnId: number = Reflect.get(each, 'returnId')
      const handover: SessionDraftHandover = Reflect.get(each, 'handover')
      if (!main.filed.has(returnId)) main.pieces.push(...piecesOf(handover))
      main.filed.add(returnId)
      if (filing === 'past its text') {
        main.textFiled = returnId
        continue
      }
      const returnedEdit = handover.followUpEdit?.holdId
      if (returnedEdit !== undefined && main.edit !== undefined && main.edit !== returnedEdit) {
        replaced.push(main.edit)
      }
      if (returnedEdit !== undefined) main.edit = returnedEdit
      filedNow.push(returnId)
    }
    if (filing === 'whole, its naming lost') main.unnamed = filedNow
    if (filing === 'whole' && filedNow.length > 0) await take(filedNow)
    // Its composer adopts the edit the drafts name, as it mounts.
    main.edit = await adopt(mainId, main.edit)
    await adoptReplaced(main, mainId)
  }

  /** What the Host still holds, what was released, and what a renewal now renews. */
  async function holdsLeft() {
    renewed.length = 0
    await leases.renewAll()
    const releasedTwice = released.length - new Set(released).size
    return { live: [...live].sort(), renewed: [...renewed].sort(), releasedTwice }
  }

  const kept = (...shown: (string | undefined)[]) =>
    [...shown.filter((holdId) => holdId !== undefined), ...replaced].sort()

  return { main, mainId, popOutFromMain, closePopOut, file, beginEdit, saveEdit, holdsLeft, kept }
}

let test: ReturnType<typeof world>

beforeEach(() => {
  test = world()
})

/** A draft a handover can carry alone, and not joined with what came back. */
const NEARLY_ALL_TEXT = 'x'.repeat(SESSION_INPUT_LIMITS.persistedTextBytes - 'first'.length)

/**
 * What the main window does before it pops the Session out again; the edit the pop-out then shows,
 * whose hold no window may end; and the text the main window ends with.
 */
const AGAIN: readonly (readonly [string, () => Promise<void>, string | undefined, string[]])[] = [
  ['with nothing of its own', async () => undefined, 'hold-pop-out', ['first', 'one', 'three']],
  [
    'with a draft of its own',
    async () => void test.main.pieces.push('two'),
    'hold-pop-out',
    ['two', 'first', 'one', 'three'],
  ],
  [
    'with a draft and a Follow-up edit of its own',
    async () => {
      test.main.pieces.push('two')
      test.beginEdit(test.main, harness.main.webContents.id, 'hold-main')
    },
    'hold-main',
    ['two', 'first', 'one', 'three'],
  ],
  [
    'after filing it past its text',
    () => test.file('past its text'),
    undefined,
    ['first', 'one', 'three'],
  ],
  [
    'after filing it past its text and sending that',
    async () => {
      await test.file('past its text')
      test.main.pieces = []
    },
    undefined,
    ['three'],
  ],
  [
    'after filing it whole, its naming lost',
    () => test.file('whole, its naming lost'),
    'hold-pop-out',
    ['first', 'one', 'three'],
  ],
  [
    'after a Pop out refused for a draft too large to join with it, then filing and shortening',
    async () => {
      test.main.pieces.push(NEARLY_ALL_TEXT)
      await expect(test.popOutFromMain()).rejects.toThrow('too large to move')
      await test.file()
      // Filed, the returned text joins the draft past what a message holds: the user shortens it.
      test.main.pieces = test.main.pieces.filter((piece) => piece !== NEARLY_ALL_TEXT)
    },
    'hold-pop-out',
    ['first', 'one', 'three'],
  ],
  [
    'after a Pop out with an edit refused for a draft too large to join, then filing and shortening',
    async () => {
      test.main.pieces.push(NEARLY_ALL_TEXT)
      test.beginEdit(test.main, test.mainId, 'hold-main')
      await expect(test.popOutFromMain()).rejects.toThrow('too large to move')
      await test.file()
      test.main.pieces = test.main.pieces.filter((piece) => piece !== NEARLY_ALL_TEXT)
    },
    'hold-pop-out',
    ['first', 'one', 'three'],
  ],
]

describe.each([
  ['named at once', 'whole'],
  ['named after a lost naming', 'whole, its naming lost'],
] as const)('popping a Session out again before what came back is filed, %s', (_naming, last) => {
  describe.each([
    ['closing without an edit', false],
    ['closing with an edit open', true],
  ])('then %s', (_closing, editOpen) => {
    it.each(AGAIN)('%s: loses no draft, joins no text twice, leaves no hold', async (...each) => {
      const [, before, shownEdit, text] = each
      test.main.pieces.push('first')
      const first = await test.popOutFromMain()
      first.pieces.push('one')
      test.beginEdit(first, first.id, 'hold-pop-out')
      await test.closePopOut()

      await before()
      const second = await test.popOutFromMain()
      expect(second.edit).toBe(shownEdit)
      // Each live hold is one a composer shows or a filed edit replaced, renewed by one page.
      const shown = test.kept(second.edit)
      const showing = { live: shown, renewed: shown, releasedTwice: 0 }
      await expect(test.holdsLeft()).resolves.toEqual(showing)
      second.pieces.push('three')
      // The user saves the edit it adopted, or keeps one open, begun here if it adopted none.
      if (!editOpen) await test.saveEdit(second, second.id)
      if (editOpen && second.edit === undefined) test.beginEdit(second, second.id, 'hold-second')
      const openEdit = second.edit
      await test.closePopOut()
      await test.file(last)
      await test.file()

      expect(test.main.pieces).toEqual(text)
      // The main window shows the edit left open. No other hold is live on the Host, renewed by a
      // window or parked, but one a filed edit replaced, and none ended twice.
      expect(test.main.edit).toBe(openEdit)
      const holds = test.kept(openEdit)
      await expect(test.holdsLeft()).resolves.toEqual({
        live: holds,
        renewed: holds,
        releasedTwice: 0,
      })
      // The main window saves every edit it shows and sends its draft, then pops the Session out
      // again: nothing comes back.
      while (test.main.edit !== undefined) await test.saveEdit(test.main, test.mainId)
      test.main.pieces = []
      await expect(test.popOutFromMain()).resolves.toEqual(
        expect.objectContaining({ pieces: [], edit: undefined }),
      )
    })
  })
})
