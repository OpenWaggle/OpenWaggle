import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { createFileMemoryActivityLog } from '../../../adapters/memory/file-memory-activity-log'
import { createFileSeenNotesStore } from '../../../adapters/memory/file-seen-notes-store'
import { createFileStoppedUndosStore } from '../../../adapters/memory/file-stopped-undos-store'
import {
  formatNoteId,
  type Note,
  type NoteScope,
  PERSONAL_NOTES,
} from '../../../domain/memory/note'
import { MemoryActivityLog } from '../../../ports/memory-activity-log'
import {
  MemoryProvider,
  MemoryProviderError,
  type MemoryProviderShape,
} from '../../../ports/memory-provider'
import { SeenNotesStore } from '../../../ports/seen-notes-store'
import { StoppedUndosStore } from '../../../ports/stopped-undos-store'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { prepareRunMemory } from '../run-memory'
import {
  deleteSessionSavedNotes,
  forgetSeenNotes,
  listSessionSavedNotes,
} from '../session-saved-notes'

const environment = { current: () => Effect.succeed('env-home') }
const PROJECT: NoteScope = { kind: 'project', projectPath: '/projects/site' }
let nextId = 0

function note(text: string, sourceSessionId?: string) {
  nextId += 1
  const saved: Note = {
    id: formatNoteId(nextId, new Uint8Array(10).fill(nextId)),
    environmentId: 'env-home',
    text,
    load: 'always',
    createdAt: nextId,
    updatedAt: nextId,
    generatedBy: sourceSessionId === undefined ? 'user' : 'agent',
    ...(sourceSessionId === undefined ? {} : { sourceSessionId }),
  }
  return saved
}

async function harness() {
  const root = await temporaryTestDirectory('session-saved-notes-')
  const provider = createCombMemoryProvider({
    personalFolder: path.join(root, 'personal'),
    projectsFolder: path.join(root, 'projects'),
  })
  const seenNotes = createFileSeenNotesStore(path.join(root, 'seen'))
  const activity = createFileMemoryActivityLog(path.join(root, 'activity.json'))
  const save = async (scope: NoteScope, saved: Note) => {
    await Effect.runPromise(provider.save({ scope, note: saved }))
    return saved
  }
  const run = <A, E>(effect: Effect.Effect<A, E, MemoryProvider | SeenNotesStore>) =>
    Effect.runPromise(
      effect.pipe(
        Effect.provideService(MemoryProvider, provider),
        Effect.provideService(SeenNotesStore, seenNotes),
        Effect.provideService(MemoryActivityLog, activity),
      ),
    )
  const personalTexts = async () =>
    (await Effect.runPromise(provider.list({ scope: PERSONAL_NOTES, expiry: 'all' }))).notes.map(
      (saved) => saved.text,
    )
  const counted = async () =>
    (await Effect.runPromise(activity.since(0))).map((entry) => [entry.kind, entry.noteId])
  return { root, provider, seenNotes, save, run, personalTexts, counted }
}

describe('the notes a deleted Session saved', () => {
  it('lists every note the Sessions saved, in each scope, and nothing else', async () => {
    const { save, run } = await harness()
    const spanish = await save(PERSONAL_NOTES, note('Answers in Spanish.', 'chat-a'))
    const metric = await save(PROJECT, note('Uses metric units.', 'chat-a'))
    await save(PERSONAL_NOTES, note('Likes tea.', 'chat-b'))
    await save(PERSONAL_NOTES, note('Written in Settings.'))

    const listed = await run(listSessionSavedNotes(['chat-a', 'chat-a', 'chat-c']))

    expect(listed).toEqual([
      { sessionId: 'chat-a', noteId: spanish.id, scope: 'personal', text: 'Answers in Spanish.' },
      { sessionId: 'chat-a', noteId: metric.id, scope: 'project', text: 'Uses metric units.' },
    ])
  })

  it('lists none without a notes store, or when it cannot be read', async () => {
    expect(await Effect.runPromise(listSessionSavedNotes(['chat-a']))).toEqual([])

    const unreachable: MemoryProviderShape = {
      kind: 'comb',
      save: () => Effect.die('unused'),
      list: () => Effect.die('unused'),
      search: () => Effect.die('unused'),
      delete: () => Effect.die('unused'),
      listBySourceSession: () =>
        Effect.fail(new MemoryProviderError('unavailable', 'The notes folder is missing.')),
    }
    const listed = await Effect.runPromise(
      listSessionSavedNotes(['chat-a']).pipe(Effect.provideService(MemoryProvider, unreachable)),
    )
    expect(listed).toEqual([])

    const deleted = await Effect.runPromise(
      deleteSessionSavedNotes(['chat-a']).pipe(Effect.provideService(MemoryProvider, unreachable)),
    )
    expect(deleted).toEqual({ deleted: 0, failure: 'The notes folder is missing.' })
  })

  it('counts the notes that went and says why others stayed when one provider fails', async () => {
    const { save, provider, counted, run } = await harness()
    const spanish = await save(PERSONAL_NOTES, note('Answers in Spanish.', 'chat-a'))
    const failure = new MemoryProviderError('invalid', 'Vault refused: The note is locked.')
    const partial: MemoryProviderShape = {
      ...provider,
      delete: (request) =>
        provider.delete(request).pipe(Effect.map(({ deleted }) => ({ deleted, failure }))),
    }

    const deletion = deleteSessionSavedNotes(['chat-a']).pipe(
      Effect.provideService(MemoryProvider, partial),
    )

    expect(await run(deletion)).toEqual({ deleted: 1, failure: failure.message })
    expect(await counted()).toEqual([['deleted', spanish.id]])
  })

  it("deletes only the deleted Sessions' notes, in every scope, and counts them", async () => {
    const { save, run, provider, personalTexts, counted } = await harness()
    const spanish = await save(PERSONAL_NOTES, note('Answers in Spanish.', 'chat-a'))
    const metric = await save(PROJECT, note('Uses metric units.', 'chat-a'))
    await save(PERSONAL_NOTES, note('Likes tea.', 'chat-b'))
    await save(PERSONAL_NOTES, note('Written in Settings.'))

    expect(await run(deleteSessionSavedNotes(['chat-a']))).toEqual({ deleted: 2 })

    expect(await personalTexts()).toEqual(['Likes tea.', 'Written in Settings.'])
    const project = await Effect.runPromise(provider.list({ scope: PROJECT, expiry: 'all' }))
    expect(project.notes).toEqual([])
    // The Memory page counts them with the notes deleted there (decision 18).
    expect(await counted()).toEqual([
      ['deleted', spanish.id],
      ['deleted', metric.id],
    ])
    expect(await run(deleteSessionSavedNotes([]))).toEqual({ deleted: 0 })
  })

  it('reaches an open Chat that read the notes as an update at its next message', async () => {
    const { root, provider, seenNotes, save, run } = await harness()
    const prepare = (chatId: string) =>
      Effect.runPromise(
        prepareRunMemory({
          settings: { ...DEFAULT_SETTINGS, memoryInChats: true },
          session: { id: SessionId(chatId), projectPath: null, chatFolderPath: root },
          worker: false,
          scheduledTask: false,
          provider,
          environment,
          seenNotes,
          approval: { decide: () => Promise.resolve({ kind: 'go-ahead' }) },
        }),
      )
    const spanish = await save(PERSONAL_NOTES, note('Answers in Spanish.', 'chat-gone'))
    const open = await prepare('chat-open')
    open?.onPendingUpdatesDelivered?.(open.pendingUpdates.map((update) => update.updateId))

    await run(deleteSessionSavedNotes(['chat-gone']))

    const next = await prepare('chat-open')
    expect(next?.pendingUpdates).toHaveLength(1)
    expect(next?.pendingUpdates[0]?.details.removed).toEqual([
      {
        noteId: spanish.id,
        scope: 'personal',
        text: 'Answers in Spanish.',
        origin: expect.anything(),
      },
    ])
  })

  it('forgets what a deleted Session was shown, and carries on when there is no record', async () => {
    const { root, seenNotes, run } = await harness()
    await Effect.runPromise(
      seenNotes.update('chat-a', () => ({
        revision: 1,
        notes: [{ scope: PERSONAL_NOTES, id: note('Likes tea.').id, text: 'Likes tea.' }],
      })),
    )

    await run(forgetSeenNotes('chat-a'))
    await run(forgetSeenNotes('chat-never-shown'))
    await Effect.runPromise(forgetSeenNotes('chat-without-store'))

    expect(await Effect.runPromise(seenNotes.read('chat-a'))).toBeUndefined()
    expect(await readdir(path.join(root, 'seen'))).toEqual([])
  })

  it('forgets the Undos a deleted Session left stopped partway, and only its own', async () => {
    const { root, run } = await harness()
    const stoppedUndos = createFileStoppedUndosStore(path.join(root, 'stopped-undos.json'))
    const gone = { sessionId: 'chat-gone', toolCallId: 'call-1' }
    const open = { sessionId: 'chat-open', toolCallId: 'call-1' }
    await Effect.runPromise(stoppedUndos.record(gone, ['n_a']))
    await Effect.runPromise(stoppedUndos.record(open, ['n_b']))

    await run(
      forgetSeenNotes('chat-gone').pipe(Effect.provideService(StoppedUndosStore, stoppedUndos)),
    )

    expect(await Effect.runPromise(stoppedUndos.remaining(gone))).toBeUndefined()
    expect(await Effect.runPromise(stoppedUndos.remaining(open))).toEqual(['n_b'])
  })
})
