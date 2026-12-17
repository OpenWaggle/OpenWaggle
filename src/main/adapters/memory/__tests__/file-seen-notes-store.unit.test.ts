import { readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { NoteId, PERSONAL_NOTES } from '../../../domain/memory/note'
import type { SeenNotesRecord } from '../../../ports/seen-notes-store'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { createFileSeenNotesStore } from '../file-seen-notes-store'

function seen(revision: number, ...texts: string[]) {
  const record: SeenNotesRecord = {
    revision,
    notes: texts.map((text, index) => ({
      scope: PERSONAL_NOTES,
      id: NoteId(`n_${index}`),
      text,
    })),
  }
  return record
}

describe('the file record of the notes each Session was shown', () => {
  it('keeps a record per Session across store instances', async () => {
    const folder = await temporaryTestDirectory('seen-notes-')
    await Effect.runPromise(
      createFileSeenNotesStore(folder).update('chat-a', () => seen(1, 'Likes tea.')),
    )

    const store = createFileSeenNotesStore(folder)
    expect(await Effect.runPromise(store.read('chat-a'))).toEqual(seen(1, 'Likes tea.'))
    expect(await Effect.runPromise(store.read('chat-b'))).toBeUndefined()
  })

  it('runs changes to one Session in order, each on the result of the last', async () => {
    const store = createFileSeenNotesStore(await temporaryTestDirectory('seen-notes-'))
    const append = (text: string) =>
      store.update('chat-a', (current) => ({
        revision: (current?.revision ?? 0) + 1,
        notes: [...(current?.notes ?? []), ...seen(0, text).notes],
      }))

    await Promise.all(['one', 'two', 'three'].map((text) => Effect.runPromise(append(text))))

    const record = await Effect.runPromise(store.read('chat-a'))
    expect(record?.revision).toBe(3)
    expect(record?.notes.map((note) => note.text)).toEqual(['one', 'two', 'three'])
  })

  it('keeps a Session ID with other characters inside its folder', async () => {
    const root = await temporaryTestDirectory('seen-notes-')
    const folder = path.join(root, 'seen')
    const store = createFileSeenNotesStore(folder)

    await Effect.runPromise(store.update('../escape', () => seen(1, 'Likes tea.')))

    expect(await readdir(root)).toEqual(['seen'])
    expect(await Effect.runPromise(store.read('../escape'))).toEqual(seen(1, 'Likes tea.'))
  })

  it('forgets a deleted Session after the changes asked for before it', async () => {
    const folder = await temporaryTestDirectory('seen-notes-')
    const store = createFileSeenNotesStore(folder)
    await Effect.runPromise(store.update('chat-b', () => seen(1, 'Likes coffee.')))

    await Promise.all([
      Effect.runPromise(store.update('chat-a', () => seen(1, 'Likes tea.'))),
      Effect.runPromise(store.remove('chat-a')),
    ])

    expect(await Effect.runPromise(store.read('chat-a'))).toBeUndefined()
    expect(await readdir(folder)).toEqual(['chat-b.json'])
    // A Session that was never shown notes has nothing to forget.
    await Effect.runPromise(store.remove('chat-c'))
  })

  it('reads an unreadable record as none', async () => {
    const folder = await temporaryTestDirectory('seen-notes-')
    await writeFile(path.join(folder, 'chat-a.json'), '{"version":1,"notes":"nope"}')

    expect(await Effect.runPromise(createFileSeenNotesStore(folder).read('chat-a'))).toBeUndefined()
  })

  it('reads a record that is not JSON as none, and the next update writes it again', async () => {
    const folder = await temporaryTestDirectory('seen-notes-')
    await writeFile(path.join(folder, 'chat-a.json'), '{"version":1,"revis')
    const store = createFileSeenNotesStore(folder)

    expect(await Effect.runPromise(store.read('chat-a'))).toBeUndefined()
    await Effect.runPromise(store.update('chat-a', (previous) => previous ?? seen(1, 'Uses bun.')))
    expect(await Effect.runPromise(store.read('chat-a'))).toEqual(seen(1, 'Uses bun.'))
  })
})
