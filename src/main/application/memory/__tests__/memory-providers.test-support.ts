import * as Effect from 'effect/Effect'
import { type Note, NoteId, type NoteScope } from '../../../domain/memory/note'
import { qualifiedNoteId } from '../../../domain/memory/note-provider-ids'
import { MemoryProviderError, type MemoryProviderShape } from '../../../ports/memory-provider'
import type { CoordinatedMemoryProvider } from '../../../ports/memory-providers'

/** A note, with the fields a test does not care about filled. */
export function testNote(id: string, text: string, overrides: Partial<Note> = {}) {
  const note: Note = {
    id: NoteId(id),
    environmentId: 'env-home',
    text,
    load: 'always',
    createdAt: 1,
    updatedAt: 1,
    generatedBy: 'agent',
    ...overrides,
  }
  return note
}

/**
 * An in-memory provider over Personal notes. With `key`, it behaves like an extension provider
 * the Host wraps: IDs qualified with the key on the way out.
 */
export function inMemoryProvider(options: {
  readonly key: string
  readonly name?: string
  readonly notes?: readonly Note[]
  readonly readOnly?: boolean
  readonly storageKind?: 'local' | 'cloud'
  readonly failing?: string
}) {
  const held = new Map<string, Note>((options.notes ?? []).map((note) => [note.id, note]))
  const own = (id: string) =>
    options.key === 'comb' || id.startsWith(`${options.key}:`)
      ? id
      : qualifiedNoteId(options.key, id)
  const fail = () =>
    Effect.fail(new MemoryProviderError('unavailable', options.failing ?? 'unavailable'))
  const provider: MemoryProviderShape = {
    kind: options.key === 'comb' ? 'comb' : 'extension',
    list: (request) =>
      options.failing === undefined
        ? Effect.succeed({
            notes: [...held.values()].filter(
              (note) => request.load === undefined || note.load === request.load,
            ),
          })
        : fail(),
    search: (request) =>
      options.failing === undefined
        ? Effect.succeed({
            results: [...held.values()]
              .filter((note) => note.text.toLowerCase().includes(request.query.toLowerCase()))
              .map((note) => ({ note })),
          })
        : fail(),
    save: (request) =>
      Effect.sync(() => {
        const note = { ...request.note, id: NoteId(own(request.note.id)) }
        const replaced = (request.replaces ?? []).filter((id) => held.delete(id))
        held.set(note.id, note)
        return { note, replaced }
      }),
    delete: (request) =>
      Effect.sync(() => ({ deleted: request.ids.filter((id) => held.delete(id)) })),
    listBySourceSession: (request) =>
      Effect.succeed({
        notes: [...held.values()]
          .filter((note) => note.sourceSessionId === request.sourceSessionId)
          .map((note) => ({ scope: { kind: 'personal' } satisfies NoteScope, note })),
      }),
  }
  const coordinated: CoordinatedMemoryProvider = {
    key: options.key,
    name: options.name ?? options.key,
    readOnly: options.readOnly === true,
    storageKind: options.storageKind ?? 'local',
    scopes: ['personal'],
    provider,
    status: () => Effect.succeed({ state: 'ready' }),
  }
  return { coordinated, held }
}
