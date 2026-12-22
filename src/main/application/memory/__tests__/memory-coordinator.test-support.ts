/**
 * A fake of the Host's Memory provider coordinator (ADR 0097) for the copy tests: several
 * providers behind one `MemoryProviderShape`, each keeping its notes under raw IDs.
 */
import * as Effect from 'effect/Effect'
import { testNote } from '../../../adapters/memory/__tests__/comb-test-support'
import { isNoteId, type Note, NoteId } from '../../../domain/memory/note'
import { COMB_PROVIDER_KEY, qualifiedNoteId } from '../../../domain/memory/note-provider-ids'
import {
  MemoryProviderError,
  type MemoryProviderShape,
  type SaveNoteRequest,
} from '../../../ports/memory-provider'

interface ProviderOptions {
  /** Note texts this provider refuses to save. */
  readonly refuse?: ReadonlySet<string>
  /** The provider's list fails with this reason. */
  readonly unreadable?: string
  /** The coordinator leaves the provider out of its lists, naming it as skipped. */
  readonly skipped?: string
}

/**
 * A coordinator over several providers, as the Host's is: it qualifies an extension provider's IDs
 * and sets each note's `providerKey`, honours `providerKey` on list and save, and lets Comb take only
 * its own IDs. Each provider keeps its notes under their raw IDs.
 */
export function coordinator(
  initial: Readonly<Record<string, readonly Note[]>>,
  options: Readonly<Record<string, ProviderOptions>> = {},
) {
  const held = new Map<string, Note[]>(
    Object.entries(initial).map(([key, notes]) => [key, [...notes]]),
  )
  const saves: SaveNoteRequest[] = []
  const shown = (key: string, note: Note) => {
    const listed: Note = {
      ...note,
      id: key === COMB_PROVIDER_KEY ? note.id : qualifiedNoteId(key, note.id),
      providerKey: key,
    }
    return listed
  }
  const provider: MemoryProviderShape = {
    kind: 'comb',
    save: (request) =>
      Effect.gen(function* () {
        saves.push(request)
        const key = request.providerKey ?? COMB_PROVIDER_KEY
        const notes = held.get(key)
        if (notes === undefined) {
          return yield* Effect.fail(new MemoryProviderError('unavailable', `No ${key}.`))
        }
        if (options[key]?.refuse?.has(request.note.text)) {
          return yield* Effect.fail(
            new MemoryProviderError('invalid', `Refused ${request.note.text}.`),
          )
        }
        if (key === COMB_PROVIDER_KEY && !isNoteId(request.note.id)) {
          return yield* Effect.fail(new MemoryProviderError('invalid', 'Invalid note ID.'))
        }
        notes.push(request.note)
        return { note: shown(key, request.note), replaced: [] }
      }),
    list: (request) =>
      Effect.gen(function* () {
        const keys = request.providerKey === undefined ? [...held.keys()] : [request.providerKey]
        const notes: Note[] = []
        const skipped: { providerKey: string; name: string; reason: string }[] = []
        for (const key of keys) {
          const unreadable = options[key]?.unreadable
          if (unreadable !== undefined) {
            return yield* Effect.fail(new MemoryProviderError('unavailable', unreadable))
          }
          const skip = options[key]?.skipped
          if (skip !== undefined) {
            skipped.push({ providerKey: key, name: key, reason: skip })
            continue
          }
          notes.push(...(held.get(key) ?? []).map((note) => shown(key, note)))
        }
        return skipped.length === 0 ? { notes } : { notes, skipped }
      }),
    search: () => Effect.succeed({ results: [] }),
    delete: () => Effect.succeed({ deleted: [] }),
    listBySourceSession: () => Effect.succeed({ notes: [] }),
  }
  const notesOf = (key: string) => held.get(key) ?? []
  return { provider, saves, notesOf }
}

/** A note an extension provider keeps under its own kind of ID. */
export function extensionNote(rawId: string, overrides: Partial<Note> = {}) {
  return { ...testNote(overrides), id: NoteId(rawId), environmentId: '' }
}
