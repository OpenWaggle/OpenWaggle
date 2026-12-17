import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AlwaysLoadedLimit } from '@shared/types/memory'
import type {
  MemoryNotesCommand,
  MemoryNotesPage,
  MemoryNotesScope,
} from '@shared/types/memory-notes-page'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { SessionSummary } from '@shared/types/session'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { createFileMemoryActivityLog } from '../../../adapters/memory/file-memory-activity-log'
import {
  NOW,
  testComb,
  testNote,
  TOMORROW,
  YESTERDAY,
} from '../../../adapters/memory/__tests__/comb-test-support'
import { type Note, PERSONAL_NOTES } from '../../../domain/memory/note'
import { MemoryActivityLog } from '../../../ports/memory-activity-log'
import { MemoryProvider } from '../../../ports/memory-provider'
import { MemoryStoreFolders } from '../../../ports/memory-store-folder'
import { SessionRepository } from '../../../ports/session-repository'
import { SettingsService } from '../../../services/settings-service'
import { memoryActivityCounts, recordMemoryActivity } from '../memory-activity'
import { manageMemoryNotes } from '../notes-management'
import { listMemoryNotesPage } from '../notes-page'

const PERSONAL: MemoryNotesScope = { kind: 'personal' }
const PROJECT_PATH = '/work/openwaggle'
const PROJECT: MemoryNotesScope = { kind: 'project', projectPath: PROJECT_PATH }

const CHAT: SessionSummary = {
  id: SessionId('chat-1'),
  title: 'Plan the Lisbon trip',
  projectPath: null,
  chatFolderPath: '/chats/lisbon',
  createdAt: NOW,
  updatedAt: NOW,
}

async function harness(limit: AlwaysLoadedLimit = 800) {
  const comb = await testComb()
  const activity = createFileMemoryActivityLog(path.join(comb.root, 'activity.json'), () => NOW)
  const layer = Layer.mergeAll(
    Layer.succeed(MemoryProvider, comb.provider),
    Layer.succeed(MemoryActivityLog, activity),
    Layer.succeed(MemoryStoreFolders, {
      folderOf: (scope) =>
        Effect.succeed({ path: scope.kind === 'personal' ? comb.folder : '/p', chosen: false }),
    }),
    Layer.succeed(
      SettingsService,
      fromPartial({
        get: () => Effect.succeed({ ...DEFAULT_SETTINGS, memoryAlwaysLoadedLimit: limit }),
      }),
    ),
    Layer.succeed(
      SessionRepository,
      fromPartial({
        listByIds: (ids: readonly SessionId[]) =>
          Effect.succeed(ids.flatMap((id) => (id === CHAT.id ? [CHAT] : []))),
      }),
    ),
  )
  const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof layer>>) =>
    Effect.runPromise(Effect.provide(effect, layer))
  return {
    ...comb,
    manage: (command: MemoryNotesCommand) => run(manageMemoryNotes(command, NOW)),
    page: async (scope: MemoryNotesScope = PERSONAL) => {
      const page: MemoryNotesPage = await run(listMemoryNotesPage(scope, NOW))
      if (page.kind !== 'loaded') throw new Error(`Unavailable: ${page.reason}`)
      return page
    },
    counts: () => run(memoryActivityCounts(NOW)),
    record: (noteId: string) => run(recordMemoryActivity('undone', [noteId], NOW)),
    list: async (scope = PERSONAL_NOTES) =>
      (await Effect.runPromise(comb.provider.list({ scope, expiry: 'all' }))).notes,
  }
}

const texts = (notes: readonly Pick<Note, 'text'>[]) => notes.map((note) => note.text)

describe('the notes page', () => {
  it('groups notes, names their source Session and marks the ones the limit leaves out', async () => {
    const memory = await harness(400)
    // 400 tokens hold the short line and three of these (about 112 tokens each), not a fourth.
    const long = 'x'.repeat(300)
    await memory.save(testNote({ text: 'Answers in Spanish.' }))
    await memory.save(testNote({ text: long, sourceSessionId: 'chat-gone' }))
    await memory.save(testNote({ text: long }))
    await memory.save(testNote({ text: long }))
    await memory.save(testNote({ text: long }))
    await memory.save(testNote({ text: 'The tax file is in Documents.', load: 'on-demand' }))
    await memory.save(testNote({ text: 'Lisbon booking QX7K2P.', expiresAt: YESTERDAY }))

    const page = await memory.page()

    expect(texts(page.alwaysLoaded.notes)).toEqual(['Answers in Spanish.', long, long, long, long])
    expect(page.alwaysLoaded.notes.map((note) => note.overLimit === true)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ])
    expect(page.alwaysLoaded).toMatchObject({ limitTokens: 400, overLimit: 1 })
    expect(page.alwaysLoaded.tokens).toBeGreaterThan(400)
    expect(texts(page.onDemand)).toEqual(['The tax file is in Documents.'])
    expect(texts(page.expired)).toEqual(['Lisbon booking QX7K2P.'])
    expect(page.alwaysLoaded.notes.map((note) => note.source)).toEqual([
      { kind: 'session', sessionId: 'chat-1', title: 'Plan the Lisbon trip', chat: true },
      { kind: 'deleted-session', sessionId: 'chat-gone' },
      { kind: 'session', sessionId: 'chat-1', title: 'Plan the Lisbon trip', chat: true },
      { kind: 'session', sessionId: 'chat-1', title: 'Plan the Lisbon trip', chat: true },
      { kind: 'session', sessionId: 'chat-1', title: 'Plan the Lisbon trip', chat: true },
    ])
    expect(page.folder).toEqual({ path: memory.folder, chosen: false })
  })
})

describe('changes from Settings', () => {
  it('edits text, details and until as the person, and counts the edit', async () => {
    const memory = await harness()
    const note = testNote({ text: 'Answers in Spanish.' })
    await memory.save(note)

    const result = await memory.manage({
      operation: 'edit',
      scope: PERSONAL,
      noteId: note.id,
      text: '  Answers in   Portuguese. ',
      details: 'Since December.',
      until: { kind: 'set', value: '2026-12-31' },
    })

    expect(result).toEqual({ kind: 'done' })
    const [edited] = await memory.list()
    expect(edited).toMatchObject({
      id: note.id,
      text: 'Answers in Portuguese.',
      details: 'Since December.',
      expiresAt: new Date(2026, 11, 32).getTime(),
      generatedBy: 'user',
      updatedAt: NOW,
      sourceSessionId: 'chat-1',
    })
    expect(await memory.counts()).toMatchObject({ edited: 1, saved: 0, deleted: 0 })
  })

  it.each([
    [{ kind: 'set', value: '2026-12-01' }, 'Choose a date that has not passed'],
    [{ kind: 'keep' }, 'The note text is empty.'],
  ] as const)('refuses an edit with until %o and changes nothing', async (until, message) => {
    const memory = await harness()
    const note = testNote()
    await memory.save(note)
    const text = until.kind === 'keep' ? ' ' : 'New text.'

    const result = await memory.manage({
      operation: 'edit',
      scope: PERSONAL,
      noteId: note.id,
      text,
      details: '',
      until,
    })

    expect(result).toMatchObject({ kind: 'refused', message: expect.stringContaining(message) })
    expect(await memory.list()).toEqual([note])
  })

  it('refuses to pin a note past the limit, and unpins freely', async () => {
    const memory = await harness(400)
    // Three lines of about 112 tokens fit 400 tokens; a fourth does not.
    const pinned = [testNote({ text: 'a'.repeat(300) }), testNote({ text: 'b'.repeat(300) })]
    await memory.save(pinned[0] ?? testNote())
    await memory.save(pinned[1] ?? testNote())
    await memory.save(testNote({ text: 'c'.repeat(300) }))
    const other = testNote({ text: 'd'.repeat(300), load: 'on-demand' })
    await memory.save(other)
    const pin = () =>
      memory.manage({ operation: 'set-load', scope: PERSONAL, noteId: other.id, load: 'always' })

    expect(await pin()).toMatchObject({
      kind: 'refused',
      message: expect.stringContaining('over the limit of 400'),
    })
    expect((await memory.list()).map((note) => note.load)).toEqual([
      'always',
      'always',
      'always',
      'on-demand',
    ])

    const unpin = await memory.manage({
      operation: 'set-load',
      scope: PERSONAL,
      noteId: pinned[0]?.id ?? '',
      load: 'on-demand',
    })
    expect(unpin).toEqual({ kind: 'done' })
    expect(await pin()).toEqual({ kind: 'done' })
  })

  it('lets an edit shorten a note while the set is over a lowered limit', async () => {
    const memory = await harness(400)
    for (const text of ['a', 'b', 'c']) await memory.save(testNote({ text: text.repeat(300) }))
    const last = testNote({ text: 'd'.repeat(250) })
    await memory.save(last)
    const edit = (text: string) =>
      memory.manage({
        operation: 'edit',
        scope: PERSONAL,
        noteId: last.id,
        text,
        details: '',
        until: { kind: 'keep' },
      })

    expect(await edit('d'.repeat(300))).toMatchObject({ kind: 'refused' })
    expect(await edit('Shorter.')).toEqual({ kind: 'done' })
  })

  it('deletes with undo, and the undone delete leaves the counts', async () => {
    const memory = await harness()
    const note = testNote()
    await memory.save(note)

    const deleted = await memory.manage({
      operation: 'delete',
      scope: PERSONAL,
      noteIds: [note.id],
    })
    if (deleted.kind !== 'deleted') throw new Error('Expected deleted notes')
    expect(deleted.notes.map((record) => record.id)).toEqual([note.id])
    expect(await memory.list()).toEqual([])
    expect(await memory.counts()).toMatchObject({ deleted: 1 })

    await memory.manage({ operation: 'restore', scope: PERSONAL, notes: deleted.notes })
    expect(texts(await memory.list())).toEqual([note.text])
    expect(await memory.counts()).toMatchObject({ deleted: 0 })
  })

  it('deletes only the expired notes', async () => {
    const memory = await harness()
    await memory.save(testNote({ text: 'Current.', expiresAt: TOMORROW }))
    await memory.save(testNote({ text: 'Over.', expiresAt: YESTERDAY }))

    const result = await memory.manage({ operation: 'delete-expired', scope: PERSONAL })

    expect(result).toMatchObject({ kind: 'deleted', notes: [{ text: 'Over.' }] })
    expect(texts(await memory.list())).toEqual(['Current.'])
  })

  it('moves a Project note to Personal notes, on demand there', async () => {
    const memory = await harness()
    const note = testNote({ text: 'Prefers tabs.' })
    const project = { kind: 'project', projectPath: PROJECT_PATH } as const
    await memory.save(note, { scope: project })

    const result = await memory.manage({
      operation: 'move-to-personal',
      projectPath: PROJECT_PATH,
      noteId: note.id,
    })

    expect(result).toEqual({ kind: 'done' })
    expect(await memory.list(project)).toEqual([])
    expect(await memory.list()).toEqual([{ ...note, load: 'on-demand' }])
    expect((await memory.page(PROJECT)).alwaysLoaded.notes).toEqual([])
  })

  it('refuses a change to a note that is no longer there', async () => {
    const memory = await harness()
    const result = await memory.manage({
      operation: 'set-load',
      scope: PERSONAL,
      noteId: testNote().id,
      load: 'on-demand',
    })
    expect(result).toMatchObject({ kind: 'refused', message: expect.stringContaining('no longer') })
  })

  it('counts saves undone in the conversation', async () => {
    const memory = await harness()
    await memory.record(testNote().id)
    expect(await memory.counts()).toEqual({ days: 30, saved: 0, undone: 1, deleted: 0, edited: 0 })
  })
})
