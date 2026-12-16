import path from 'node:path'
import type { NoteChange } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { createFileMemoryActivityLog } from '../../../adapters/memory/file-memory-activity-log'
import { PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryActivityLog } from '../../../ports/memory-activity-log'
import { MemoryProviderError, type MemoryProviderShape } from '../../../ports/memory-provider'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { readNoteChangeState, revertNoteChange } from '../note-change-revert'
import { createSaveNoteTool } from '../save-note-tool'

/** What a test passes `save_note`. */
interface SaveNoteArgs {
  readonly text?: string
  readonly replaces?: readonly string[]
}

/** Undo over Comb whose second save fails once, as when the notes folder goes offline. */
async function harness() {
  const root = await temporaryTestDirectory('note-change-revert-partial-')
  const comb = createCombMemoryProvider({ personalFolder: path.join(root, 'personal') })
  let saves = 0
  const failing: MemoryProviderShape = {
    ...comb,
    save: (request) => {
      saves += 1
      return saves === 2
        ? Effect.fail(new MemoryProviderError('unavailable', 'The notes folder is offline.'))
        : comb.save(request)
    },
  }
  const activity = createFileMemoryActivityLog(path.join(root, 'activity.json'))
  const saveNote = createSaveNoteTool({
    scope: PERSONAL_NOTES,
    sourceSessionId: 'chat-1',
    provider: comb,
    environment: { current: () => Effect.succeed('env-home') },
    alwaysLoadedLimit: 800,
    approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
  })
  const save = async (args: SaveNoteArgs) => {
    const { details } = await saveNote.execute(args)
    if (details?.kind !== 'saved' && details?.kind !== 'removed') throw new Error('Not changed')
    return details
  }
  const undo = (change: NoteChange) =>
    Effect.runPromise(
      revertNoteChange({
        provider: failing,
        scope: PERSONAL_NOTES,
        change,
        action: 'undo',
        sessionId: 'chat-1',
        alwaysLoadedLimit: 800,
      }).pipe(Effect.provideService(MemoryActivityLog, activity)),
    )
  const state = (change: NoteChange) =>
    Effect.runPromise(readNoteChangeState({ provider: comb, scope: PERSONAL_NOTES, change }))
  const texts = async () =>
    (await Effect.runPromise(comb.list({ scope: PERSONAL_NOTES, expiry: 'all' }))).notes
      .map((note) => note.text)
      .sort()
  const counted = async () =>
    (await Effect.runPromise(activity.since(0))).map((entry) => [entry.kind, entry.noteId])
  return { save, undo, state, texts, counted }
}

function idOf(change: NoteChange) {
  if (change.kind !== 'saved') throw new Error('Expected a saved note')
  return change.noteId
}

describe('an Undo whose second write fails', () => {
  it('says which notes of a correction came back, and finishes when undone again', async () => {
    const { save, undo, state, texts, counted } = await harness()
    const city = await save({ text: 'Lives in Lisbon.' })
    const work = await save({ text: 'Works from home.' })
    const correction = await save({
      text: 'Lives in Porto and works from home.',
      replaces: [idOf(city), idOf(work)],
    })

    expect(await undo(correction)).toEqual({
      state: 'applied',
      message: expect.stringMatching(
        /^Undo stopped partway: “Lives in Lisbon\.” came back.*Undo again to finish\.$/,
      ),
    })
    expect(await texts()).toEqual(['Lives in Lisbon.'])
    expect(await state(correction)).toBe('applied')
    expect(await counted()).toEqual([['undone', idOf(correction)]])

    expect(await undo(correction)).toEqual({ state: 'undone' })
    expect(await texts()).toEqual(['Lives in Lisbon.', 'Works from home.'])
    expect(await counted()).toEqual([['undone', idOf(correction)]])
  })

  it('counts only the removed notes it brought back, and brings back the rest when undone again', async () => {
    const { save, undo, texts, counted } = await harness()
    const city = await save({ text: 'Lives in Lisbon.' })
    const work = await save({ text: 'Works from home.' })
    const removal = await save({ replaces: [idOf(city), idOf(work)] })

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
})
