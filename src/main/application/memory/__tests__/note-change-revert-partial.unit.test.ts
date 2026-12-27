import path from 'node:path'
import type { NoteChange } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { createFileMemoryActivityLog } from '../../../adapters/memory/file-memory-activity-log'
import { createFileReplacedNotesStore } from '../../../adapters/memory/file-replaced-notes-store'
import { createFileStoppedUndosStore } from '../../../adapters/memory/file-stopped-undos-store'
import { NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryActivityLog } from '../../../ports/memory-activity-log'
import {
  MemoryProviderError,
  MemoryProviderRefusal,
  type MemoryProviderShape,
} from '../../../ports/memory-provider'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { readNoteChangeState, revertNoteChange } from '../note-change-revert'
import { createSaveNoteTool } from '../save-note-tool'

/** What a test passes `save_note`. */
interface SaveNoteArgs {
  readonly text?: string
  readonly replaces?: readonly string[]
}

const ROW = { sessionId: 'chat-1', toolCallId: 'call-correction' }

/**
 * Undo over Comb with the Host's record of stopped Undos. `failSave(n)` makes the nth save from
 * then fail once, as when the notes folder goes offline; `written` lists the notes Undo saved.
 */
async function harness(options: { readonly withoutStore?: boolean } = {}) {
  const root = await temporaryTestDirectory('note-change-revert-partial-')
  const comb = createCombMemoryProvider({ personalFolder: path.join(root, 'personal') })
  let failAt: number | null = null
  let failure = new MemoryProviderError('unavailable', 'The notes folder is offline.')
  const written: string[] = []
  const failing: MemoryProviderShape = {
    ...comb,
    save: (request) => {
      if (failAt !== null) {
        failAt -= 1
        if (failAt === 0) {
          failAt = null
          return Effect.fail(failure)
        }
      }
      written.push(request.note.text)
      return comb.save(request)
    },
  }
  const activity = createFileMemoryActivityLog(path.join(root, 'activity.json'))
  const stoppedUndos = createFileStoppedUndosStore(path.join(root, 'stopped-undos.json'))
  const replacedNotes = createFileReplacedNotesStore(path.join(root, 'replaced-notes.json'))
  const saveNoteIn = (sessionId: string) =>
    createSaveNoteTool({
      scope: PERSONAL_NOTES,
      sourceSessionId: sessionId,
      provider: comb,
      environment: { current: () => Effect.succeed('env-home') },
      alwaysLoadedLimit: 800,
      approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
    })
  const saveIn = (sessionId: string) => async (args: SaveNoteArgs) => {
    const { details } = await saveNoteIn(sessionId).execute(args)
    if (details?.kind !== 'saved' && details?.kind !== 'removed') throw new Error('Not changed')
    return details
  }
  const input = (change: NoteChange) => ({
    provider: failing,
    scope: PERSONAL_NOTES,
    change,
    ...ROW,
    replacedNotes,
    ...(options.withoutStore ? {} : { stoppedUndos }),
  })
  const revert = (action: 'undo' | 'restore') => async (change: NoteChange) => {
    written.length = 0
    return Effect.runPromise(
      revertNoteChange({ ...input(change), action, alwaysLoadedLimit: 800 }).pipe(
        Effect.provideService(MemoryActivityLog, activity),
      ),
    )
  }
  const state = (change: NoteChange) => Effect.runPromise(readNoteChangeState(input(change)))
  const notes = async () =>
    (await Effect.runPromise(comb.list({ scope: PERSONAL_NOTES, expiry: 'all' }))).notes
  const texts = async () => (await notes()).map((note) => note.text).sort()
  const deleteNote = (id: string) =>
    Effect.runPromise(comb.delete({ scope: PERSONAL_NOTES, ids: [NoteId(id)] }))
  const recorded = () => Effect.runPromise(stoppedUndos.remaining(ROW))
  const markReplaced = (ids: readonly string[]) => Effect.runPromise(replacedNotes.add(ids))
  const counted = async () =>
    (await Effect.runPromise(activity.since(0))).map((entry) => [entry.kind, entry.noteId])
  const failSave = (nth: number, error = failure) => {
    failAt = nth
    failure = error
  }
  return {
    save: saveIn('chat-1'),
    saveIn,
    undo: revert('undo'),
    restore: revert('restore'),
    state,
    texts,
    deleteNote,
    recorded,
    markReplaced,
    counted,
    failSave,
    written: () => [...written],
  }
}

function idOf(change: NoteChange) {
  if (change.kind !== 'saved') throw new Error('Expected a saved note')
  return change.noteId
}

async function correctionOfTwo(save: (args: SaveNoteArgs) => Promise<NoteChange>) {
  const city = await save({ text: 'Lives in Lisbon.' })
  const work = await save({ text: 'Works from home.' })
  const correction = await save({
    text: 'Lives in Porto and works from home.',
    replaces: [idOf(city), idOf(work)],
  })
  return { city: idOf(city), work: idOf(work), correction }
}

describe('an Undo whose second write fails', () => {
  it('says which notes of a correction came back, and finishes when undone again', async () => {
    const { save, undo, state, texts, recorded, counted, failSave, written } = await harness()
    const { work, correction } = await correctionOfTwo(save)
    failSave(2)

    expect(await undo(correction)).toEqual({
      state: 'applied',
      message: expect.stringMatching(
        /^Undo stopped partway: “Lives in Lisbon\.” came back.*Undo again to finish\.$/,
      ),
    })
    expect(await texts()).toEqual(['Lives in Lisbon.'])
    expect(await state(correction)).toBe('applied')
    expect(await recorded()).toEqual([work])
    expect(await counted()).toEqual([['undone', idOf(correction)]])

    // Undo again writes only the note the first Undo left, and forgets the record.
    expect(await undo(correction)).toEqual({ state: 'undone' })
    expect(written()).toEqual(['Works from home.'])
    expect(await texts()).toEqual(['Lives in Lisbon.', 'Works from home.'])
    expect(await recorded()).toBeUndefined()
    expect(await counted()).toEqual([['undone', idOf(correction)]])
  })

  it('counts only the removed notes it brought back, and brings back the rest when undone again', async () => {
    const { save, undo, texts, counted, failSave } = await harness()
    const city = await save({ text: 'Lives in Lisbon.' })
    const work = await save({ text: 'Works from home.' })
    const removal = await save({ replaces: [idOf(city), idOf(work)] })
    failSave(2)

    expect(await undo(removal)).toMatchObject({
      state: 'applied',
      message: expect.stringContaining('“Lives in Lisbon.” came back'),
    })
    expect(await texts()).toEqual(['Lives in Lisbon.'])
    expect(await counted()).toEqual([['undone', idOf(city)]])

    expect(await undo(removal)).toEqual({ state: 'undone' })
    expect(await texts()).toEqual(['Lives in Lisbon.', 'Works from home.'])
    expect(await counted()).toEqual([
      ['undone', idOf(city)],
      ['undone', idOf(work)],
    ])
  })

  it('never brings back a note the person deleted after the Undo stopped', async () => {
    const { save, undo, state, texts, deleteNote, failSave, written } = await harness()
    const { city, correction } = await correctionOfTwo(save)
    failSave(2)
    await undo(correction)
    await deleteNote(city)

    expect(await state(correction)).toBe('changed')
    expect(await undo(correction)).toEqual({
      state: 'changed',
      message: expect.stringContaining('changed since'),
    })
    expect(written()).toEqual([])
    expect(await texts()).toEqual([])
  })

  it('keeps the record when a Restore arrives while the Undo is left to finish', async () => {
    const { save, undo, restore, texts, recorded, failSave, written } = await harness()
    const { work, correction } = await correctionOfTwo(save)
    failSave(2)
    await undo(correction)

    // A stale window or a second press: the row reads applied, but nothing is written.
    expect(await restore(correction)).toEqual({
      state: 'applied',
      message: expect.stringContaining('Undo again to finish'),
    })
    expect(written()).toEqual([])
    expect(await texts()).toEqual(['Lives in Lisbon.'])
    expect(await recorded()).toEqual([work])

    expect(await undo(correction)).toEqual({ state: 'undone' })
    expect(written()).toEqual(['Works from home.'])
    expect(await recorded()).toBeUndefined()
  })

  it('forgets the record on Undo, not on a state read, once the notes changed since', async () => {
    const { save, undo, state, deleteNote, recorded, failSave, written } = await harness()
    const { city, work, correction } = await correctionOfTwo(save)
    failSave(2)
    await undo(correction)
    expect(await recorded()).toEqual([work])
    await deleteNote(city)

    // Reading the row's state never writes.
    expect(await state(correction)).toBe('changed')
    expect(await recorded()).toEqual([work])

    expect(await undo(correction)).toMatchObject({ state: 'changed' })
    expect(written()).toEqual([])
    expect(await recorded()).toBeUndefined()
  })

  it('forgets the record on Restore, writing nothing, once another change replaced the notes', async () => {
    const { save, saveIn, undo, restore, state, texts, recorded, markReplaced, failSave, written } =
      await harness()
    const { city, work, correction } = await correctionOfTwo(save)
    failSave(2)
    await undo(correction)
    // Another Session corrects the note that came back, and the note the change wrote is recorded
    // as replaced: every note it wrote is gone that way, and none it took away is back.
    await saveIn('chat-2')({ text: 'Lives in Madrid.', replaces: [city] })
    await markReplaced([idOf(correction)])

    expect(await state(correction)).toBe('replaced')
    expect(await recorded()).toEqual([work])

    expect(await restore(correction)).toEqual({
      state: 'replaced',
      message: expect.stringContaining('replaced this note'),
    })
    expect(written()).toEqual([])
    expect(await texts()).toEqual(['Lives in Madrid.'])
    expect(await recorded()).toBeUndefined()
  })

  it('says why the other notes stayed when their provider refused, and no other reason', async () => {
    const { save, undo, failSave } = await harness()
    const refused = await correctionOfTwo(save)
    failSave(2, new MemoryProviderRefusal('Obsidian vault refused: The note is locked.'))

    expect((await undo(refused.correction)).message).toBe(
      'Undo stopped partway: “Lives in Lisbon.” came back, and the other notes could not be written. Obsidian vault refused: The note is locked. Undo again to finish.',
    )
    failSave(1, new MemoryProviderError('unavailable', 'EACCES /Users/ada/notes'))
    expect((await undo(refused.correction)).message).not.toContain('/Users/ada')
  })

  it('leaves the row as it was when the first write is refused', async () => {
    const { save, undo, markReplaced, state, failSave } = await harness()
    const { city, work, correction } = await correctionOfTwo(save)
    await markReplaced([city, work])
    const before = await state(correction)
    failSave(1, new MemoryProviderRefusal('Obsidian vault refused: The note is locked.'))

    expect(await undo(correction)).toEqual({
      state: before,
      message: 'Nothing changed: Obsidian vault refused: The note is locked.',
    })
    expect(await state(correction)).toBe(before)
  })

  it('records nothing when the first write fails, as nothing changed', async () => {
    const { save, undo, state, texts, recorded, failSave } = await harness()
    const { correction } = await correctionOfTwo(save)
    failSave(1)

    expect(await undo(correction)).toMatchObject({ state: 'unavailable' })
    expect(await texts()).toEqual(['Lives in Porto and works from home.'])
    expect(await recorded()).toBeUndefined()
    expect(await state(correction)).toBe('applied')
  })

  it('offers no Undo again without the Host’s record of stopped Undos', async () => {
    const { save, undo, state, failSave } = await harness({ withoutStore: true })
    const { correction } = await correctionOfTwo(save)
    failSave(2)

    const outcome = await undo(correction)
    expect(outcome).toEqual({ state: 'changed', message: expect.stringContaining('came back') })
    expect(outcome.message).not.toContain('Undo again')
    expect(await state(correction)).toBe('changed')
  })
})

describe('a full Undo whose notes changed since', () => {
  it('reads changed when one restored note was deleted, and does not bring it back', async () => {
    const { save, undo, state, texts, deleteNote, written } = await harness()
    const { city, correction } = await correctionOfTwo(save)
    expect(await undo(correction)).toEqual({ state: 'undone' })
    await deleteNote(city)

    expect(await state(correction)).toBe('changed')
    expect(await undo(correction)).toEqual({
      state: 'changed',
      message: expect.stringContaining('changed since'),
    })
    expect(written()).toEqual([])
    expect(await texts()).toEqual(['Works from home.'])
  })

  it('reads changed when another Session corrected a restored note', async () => {
    const { save, saveIn, undo, state, texts, written } = await harness()
    const { city, correction } = await correctionOfTwo(save)
    expect(await undo(correction)).toEqual({ state: 'undone' })
    await saveIn('chat-2')({ text: 'Lives in Madrid.', replaces: [city] })

    expect(await state(correction)).toBe('changed')
    expect(await undo(correction)).toMatchObject({ state: 'changed' })
    expect(written()).toEqual([])
    expect(await texts()).toEqual(['Lives in Madrid.', 'Works from home.'])
  })
})
