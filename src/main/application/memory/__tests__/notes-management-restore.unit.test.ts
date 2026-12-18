import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import { decodeUnknownOrThrow } from '@shared/schema'
import { memoryNotesCommandSchema } from '@shared/schemas/memory-notes-page'
import type { MemoryNotesCommand, MemoryNotesScope } from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { createFileMemoryActivityLog } from '../../../adapters/memory/file-memory-activity-log'
import { NOW, testComb, testNote } from '../../../adapters/memory/__tests__/comb-test-support'
import { type Note, PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryActivityLog } from '../../../ports/memory-activity-log'
import {
  MemoryProvider,
  MemoryProviderError,
  type MemoryProviderShape,
} from '../../../ports/memory-provider'
import { SettingsService } from '../../../services/settings-service'
import { memoryActivityCounts } from '../memory-activity'
import { manageMemoryNotes } from '../notes-management'

const PERSONAL: MemoryNotesScope = { kind: 'personal' }

/** Settings > Memory over Comb, whose save fails once, at `failingSave` (1 is the first). */
async function harness(failingSave: number) {
  const comb = await testComb()
  let saves = 0
  const provider: MemoryProviderShape = {
    ...comb.provider,
    save: (request) => {
      saves += 1
      return saves === failingSave
        ? Effect.fail(new MemoryProviderError('unavailable', 'The notes folder is offline.'))
        : comb.provider.save(request)
    },
  }
  const activity = createFileMemoryActivityLog(path.join(comb.root, 'activity.json'), () => NOW)
  const layer = Layer.mergeAll(
    Layer.succeed(MemoryProvider, provider),
    Layer.succeed(MemoryActivityLog, activity),
    Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) })),
  )
  const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof layer>>) =>
    Effect.runPromise(Effect.provide(effect, layer))
  return {
    ...comb,
    manage: (command: MemoryNotesCommand) => run(manageMemoryNotes(command, NOW)),
    deletedCount: async () => (await run(memoryActivityCounts(NOW))).deleted,
    texts: async () =>
      (await Effect.runPromise(comb.provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))).notes
        .map((note) => note.text)
        .sort(),
  }
}

describe('Undo of a delete in Settings > Memory that stops partway', () => {
  it('names the notes it brought back, counts only them, and finishes when run again', async () => {
    const memory = await harness(2)
    const first = testNote({ text: 'Lives in Lisbon.' })
    const second = testNote({ text: 'Works from home.' })
    await memory.save(first)
    await memory.save(second)
    const deleted = await memory.manage({
      operation: 'delete',
      scope: { kind: 'personal' },
      noteIds: [first.id, second.id],
    })
    if (deleted.kind !== 'deleted') throw new Error('Expected deleted notes')
    const undo: MemoryNotesCommand = {
      operation: 'restore',
      scope: { kind: 'personal' },
      notes: deleted.notes,
    }

    const partly = await memory.manage(undo)

    expect(partly).toEqual({
      kind: 'refused',
      message: expect.stringMatching(
        /^Only some notes came back: “Lives in Lisbon\.”\. The others could not be restored: The notes folder is offline\. Undo again/,
      ),
    })
    expect(await memory.texts()).toEqual(['Lives in Lisbon.'])
    expect(await memory.deletedCount()).toBe(1)

    expect(await memory.manage(undo)).toEqual({ kind: 'done' })
    expect(await memory.texts()).toEqual(['Lives in Lisbon.', 'Works from home.'])
    expect(await memory.deletedCount()).toBe(0)
  })

  it('says nothing changed when the first note cannot be restored', async () => {
    const memory = await harness(1)
    const note = testNote({ text: 'Lives in Lisbon.' })

    const result = await memory.manage({
      operation: 'restore',
      scope: { kind: 'personal' },
      notes: [note],
    })

    expect(result).toEqual({
      kind: 'refused',
      message: 'Nothing changed: The notes folder is offline.',
    })
    expect(await memory.texts()).toEqual([])
  })
})

describe('a note imported from another tool', () => {
  it('keeps where it came from through an edit, a pin, and a delete undone', async () => {
    const memory = await harness(0)
    const list = async () =>
      (await Effect.runPromise(memory.provider.list({ scope: PERSONAL_NOTES, expiry: 'all' })))
        .notes
    const { sourceSessionId: _none, ...rest } = testNote({ load: 'on-demand', generatedBy: 'user' })
    const note: Note = { ...rest, importedFrom: 'Hermes USER.md' }
    await memory.save(note)

    await memory.manage({
      operation: 'edit',
      scope: PERSONAL,
      noteId: note.id,
      text: 'Answers in Portuguese.',
      details: '',
      until: { kind: 'keep' },
    })
    await memory.manage({ operation: 'set-load', scope: PERSONAL, noteId: note.id, load: 'always' })
    expect(await list()).toEqual([
      expect.objectContaining({ text: 'Answers in Portuguese.', importedFrom: 'Hermes USER.md' }),
    ])

    const deleted = await memory.manage({
      operation: 'delete',
      scope: PERSONAL,
      noteIds: [note.id],
    })
    if (deleted.kind !== 'deleted') throw new Error('Expected deleted notes')
    // The restore crosses IPC, so it is decoded as the Session Host decodes it.
    const restore = decodeUnknownOrThrow(memoryNotesCommandSchema, {
      operation: 'restore',
      scope: PERSONAL,
      notes: deleted.notes,
    })
    await memory.manage(restore)

    expect(await list()).toEqual([
      expect.objectContaining({ id: note.id, importedFrom: 'Hermes USER.md' }),
    ])
  })
})
