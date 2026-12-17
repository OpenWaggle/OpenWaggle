import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import type { NoteChange, NoteToolDetails } from '@shared/types/memory'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { createFileMemoryActivityLog } from '../../../adapters/memory/file-memory-activity-log'
import { createFileReplacedNotesStore } from '../../../adapters/memory/file-replaced-notes-store'
import { createFileSeenNotesStore } from '../../../adapters/memory/file-seen-notes-store'
import { NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryActivityLog } from '../../../ports/memory-activity-log'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { readNoteChangeState, revertNoteChange } from '../note-change-revert'
import { prepareRunMemory } from '../run-memory'
import { createSaveNoteTool } from '../save-note-tool'

/** What a test passes `save_note`. */
interface SaveNoteArgs {
  readonly text?: string
  readonly details?: string
  readonly load?: 'always' | 'on-demand'
  readonly replaces?: readonly string[]
}

async function harness(options: { readonly broken?: boolean; readonly limit?: number } = {}) {
  const root = await temporaryTestDirectory('note-change-revert-')
  const personalFolder = path.join(root, 'personal')
  if (options.broken) await writeFile(personalFolder, 'not a folder')
  const provider = createCombMemoryProvider({ personalFolder })
  const seenNotes = createFileSeenNotesStore(path.join(root, 'seen-notes'))
  const replacedNotes = createFileReplacedNotesStore(path.join(root, 'replaced-notes.json'))
  const activity = createFileMemoryActivityLog(path.join(root, 'activity.json'))
  const saveNote = createSaveNoteTool({
    scope: PERSONAL_NOTES,
    sourceSessionId: 'chat-1',
    provider,
    environment: { current: () => Effect.succeed('env-home') },
    alwaysLoadedLimit: 800,
    approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
  })
  async function save(args: SaveNoteArgs) {
    const result = await saveNote.execute(args)
    return changeOf(result.details)
  }
  const notes = async () =>
    (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))).notes
  const row = { sessionId: 'chat-1', toolCallId: 'call-1' }
  const target = (change: NoteChange) => ({ provider, scope: PERSONAL_NOTES, change, ...row })
  const state = (change: NoteChange) =>
    Effect.runPromise(readNoteChangeState({ ...target(change), replacedNotes }))
  const revert = (change: NoteChange, action: 'undo' | 'restore') =>
    Effect.runPromise(
      revertNoteChange({
        ...target(change),
        action,
        alwaysLoadedLimit: options.limit ?? 800,
        seenNotes,
        replacedNotes,
      }).pipe(Effect.provideService(MemoryActivityLog, activity)),
    )
  /** A Chat's Run, whose `save_note` records a correction's replaced notes as the Host's does. */
  const chatSaveNote = async (chatId: string) => {
    const memory = await Effect.runPromise(
      prepareRunMemory({
        settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
        session: { id: SessionId(chatId), projectPath: null, chatFolderPath: root },
        worker: false,
        scheduledTask: false,
        provider,
        environment: { current: () => Effect.succeed('env-home') },
        seenNotes,
        replacedNotes,
        approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
      }),
    )
    const tool = memory?.tools.find((candidate) => candidate.name === 'save_note')
    if (!tool) throw new Error('The Run has no save_note tool')
    return async (args: SaveNoteArgs) => changeOf((await tool.execute(args)).details)
  }
  const counted = async () =>
    (await Effect.runPromise(activity.since(0))).map((entry) => [entry.kind, entry.noteId])
  return { provider, seenNotes, save, notes, state, revert, chatSaveNote, counted }
}

function changeOf(details: NoteToolDetails | null) {
  if (details?.kind !== 'saved' && details?.kind !== 'removed') {
    throw new Error('Expected save_note to change the notes')
  }
  return details
}

function idOf(change: NoteChange) {
  if (change.kind !== 'saved') throw new Error('Expected a saved note')
  return change.noteId
}

describe('Undo and Restore of a save_note change (#622 decision 20)', () => {
  it('undoes a save by deleting the note, and restores it with every field', async () => {
    const { save, notes, state, revert } = await harness()
    const change = await save({ text: 'Answers in Spanish', details: 'Since December' })
    const [saved] = await notes()

    expect(await state(change)).toBe('applied')
    expect(await revert(change, 'undo')).toEqual({ state: 'undone' })
    expect(await notes()).toEqual([])
    expect(await state(change)).toBe('undone')

    expect(await revert(change, 'restore')).toEqual({ state: 'applied' })
    expect(await notes()).toEqual([saved])
  })

  it('undoes a correction by bringing back the replaced notes, and restores the correction', async () => {
    const { save, notes, state, revert } = await harness()
    const first = await save({ text: 'Lives in Lisbon' })
    const second = await save({ text: 'Works from home' })
    const correction = await save({
      text: 'Lives in Porto and works from home',
      replaces: [idOf(first), idOf(second)],
    })
    const texts = async () => (await notes()).map((note) => note.text).sort()

    expect(await texts()).toEqual(['Lives in Porto and works from home'])
    expect(await revert(correction, 'undo')).toEqual({ state: 'undone' })
    expect(await texts()).toEqual(['Lives in Lisbon', 'Works from home'])
    expect(await state(first)).toBe('applied')

    expect(await revert(correction, 'restore')).toEqual({ state: 'applied' })
    expect(await texts()).toEqual(['Lives in Porto and works from home'])
  })

  it('undoes a removal by restoring the removed notes, and removes them again on Restore', async () => {
    const { save, notes, revert } = await harness()
    const saved = await save({ text: 'Has a dog called Rex', load: 'on-demand' })
    const removal = await save({ replaces: [idOf(saved)] })
    expect(removal.kind).toBe('removed')

    expect(await revert(removal, 'undo')).toEqual({ state: 'undone' })
    expect(await notes()).toEqual([
      expect.objectContaining({ id: idOf(saved), text: 'Has a dog called Rex', load: 'on-demand' }),
    ])
    expect(await revert(removal, 'restore')).toEqual({ state: 'applied' })
    expect(await notes()).toEqual([])
  })

  it('leaves a note that changed elsewhere as it is, and says so quietly', async () => {
    const { provider, save, notes, state, revert } = await harness()
    const change = await save({ text: 'Prefers tea' })
    const [saved] = await notes()
    if (!saved) throw new Error('Expected the note to be saved')
    // Edited in Settings: same ID, new text.
    await Effect.runPromise(
      provider.save({ scope: PERSONAL_NOTES, note: { ...saved, text: 'Prefers green tea' } }),
    )

    expect(await state(change)).toBe('changed')
    expect(await revert(change, 'undo')).toEqual({
      state: 'changed',
      message: expect.stringContaining('changed since'),
    })
    expect((await notes()).map((note) => note.text)).toEqual(['Prefers green tea'])
  })

  it('reads a save a later correction replaced as replaced, in this Chat or another', async () => {
    const { state, revert, notes, chatSaveNote } = await harness()
    const inChatA = await chatSaveNote('chat-a')
    const inChatB = await chatSaveNote('chat-b')
    const tea = await inChatA({ text: 'Prefers tea' })
    const city = await inChatA({ text: 'Lives in Lisbon' })
    // Corrected in the same Chat, and in another one.
    await inChatA({ text: 'Prefers green tea', replaces: [idOf(tea)] })
    const moved = await inChatB({ text: 'Lives in Porto', replaces: [idOf(city)] })

    expect(await state(tea)).toBe('replaced')
    expect(await state(city)).toBe('replaced')
    expect(await revert(city, 'restore')).toEqual({
      state: 'replaced',
      message: expect.stringContaining('A later correction replaced this note'),
    })
    expect((await notes()).map((note) => note.text).sort()).toEqual([
      'Lives in Porto',
      'Prefers green tea',
    ])

    // Undo of the correction brings the note back, so its save is applied again.
    await revert(moved, 'undo')
    expect(await state(city)).toBe('applied')
    // And Undo of that save then reads as undone, not replaced.
    await revert(city, 'undo')
    expect(await state(city)).toBe('undone')
  })

  it('counts an Undo as a save undone in the chat, and a Restore takes it back', async () => {
    const { save, revert, counted } = await harness()
    const change = await save({ text: 'Uses metric units' })

    await revert(change, 'undo')
    expect(await counted()).toEqual([['undone', idOf(change)]])
    await revert(change, 'restore')
    expect(await counted()).toEqual([])
  })

  it('does nothing when the change is already undone, as from a second window', async () => {
    const { save, revert } = await harness()
    const change = await save({ text: 'Uses metric units' })
    await revert(change, 'undo')

    expect(await revert(change, 'undo')).toEqual({ state: 'undone' })
  })

  it('records the Undo as the Session’s own change, so only other Sessions are told', async () => {
    const { save, seenNotes, revert } = await harness()
    const change = await save({ text: 'Uses metric units' })
    const noteId = idOf(change)
    await Effect.runPromise(
      seenNotes.update('chat-2', () => ({
        revision: 1,
        notes: [{ scope: PERSONAL_NOTES, id: NoteId(noteId), text: 'Uses metric units' }],
      })),
    )
    await Effect.runPromise(
      seenNotes.update('chat-1', () => ({
        revision: 1,
        notes: [{ scope: PERSONAL_NOTES, id: NoteId(noteId), text: 'Uses metric units' }],
      })),
    )

    await revert(change, 'undo')

    expect((await Effect.runPromise(seenNotes.read('chat-1')))?.notes).toEqual([])
    expect((await Effect.runPromise(seenNotes.read('chat-2')))?.notes).toHaveLength(1)
  })

  it('cannot restore a save recorded before results kept the whole note', async () => {
    const { save, revert } = await harness()
    const change = await save({ text: 'Drinks coffee black' })
    if (change.kind !== 'saved') throw new Error('Expected a saved note')
    const older: NoteChange = {
      kind: 'saved',
      scope: change.scope,
      noteId: change.noteId,
      text: change.text,
      load: change.load,
    }
    await revert(older, 'undo')

    expect(await revert(older, 'restore')).toEqual({
      state: 'undone',
      message: expect.stringContaining('before it could be restored'),
    })
  })

  it('never writes a note record the window changed past what save_note keeps', async () => {
    const { save, notes, revert } = await harness()
    const change = await save({ text: 'Drinks coffee black' })
    if (change.kind !== 'saved' || !change.note) throw new Error('Expected a whole saved note')
    await revert(change, 'undo')
    const forged: NoteChange = {
      ...change,
      note: {
        ...change.note,
        load: 'on-demand',
        text: 'x'.repeat(5_000),
        details: 'y'.repeat(50_000),
      },
    }

    expect(await revert(forged, 'restore')).toEqual({
      state: 'undone',
      message: expect.stringContaining('cannot be written back'),
    })
    expect(await notes()).toEqual([])
  })

  it('restores an always-loaded note only within the limit', async () => {
    const { save, notes, revert } = await harness({ limit: 40 })
    const kept = await save({ text: 'Answers in Spanish, briefly, with examples.' })
    await revert(kept, 'undo')
    // Another always-loaded note takes the room while the first is undone.
    await save({ text: 'Uses metric units and 24-hour times always.' })

    expect(await revert(kept, 'restore')).toEqual({
      state: 'undone',
      message: expect.stringContaining('over the limit of 40'),
    })
    expect((await notes()).map((note) => note.text)).toEqual([
      'Uses metric units and 24-hour times always.',
    ])
  })

  it('undoes a correction even when the note it brings back no longer fits the limit', async () => {
    const { save, notes, revert } = await harness({ limit: 40 })
    const pinned = await save({ text: 'Answers in Spanish, briefly, with examples.' })
    const correction = await save({
      text: 'Answers in Spanish.',
      load: 'on-demand',
      replaces: [idOf(pinned)],
    })
    await save({ text: 'Uses metric units and 24-hour times always.' })

    expect(await revert(correction, 'undo')).toEqual({ state: 'undone' })
    expect((await notes()).map((note) => note.text).sort()).toEqual([
      'Answers in Spanish, briefly, with examples.',
      'Uses metric units and 24-hour times always.',
    ])
  })

  it('reports Memory unavailable when the notes cannot be read', async () => {
    const { state, revert } = await harness({ broken: true })
    const change: NoteChange = {
      kind: 'saved',
      scope: 'personal',
      noteId: 'n_0000000000aaaaaaaaaaaaaaaa',
      text: 'Anything',
      load: 'always',
    }

    expect(await state(change)).toBe('unavailable')
    expect(await revert(change, 'undo')).toEqual({
      state: 'unavailable',
      message: 'Memory is unavailable right now, so nothing changed.',
    })
  })
})
