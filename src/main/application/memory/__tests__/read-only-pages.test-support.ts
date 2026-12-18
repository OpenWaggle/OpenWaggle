import * as Effect from 'effect/Effect'
import { formatPageNoteId, type Note, PAGE_NOTE_ID_DIGEST_BYTES } from '../../../domain/memory/note'
import type { MemoryProviderShape, NoteSearchResult } from '../../../ports/memory-provider'

/** A page the user wrote in their vault, as the Vault provider returns it. */
export function userPage(overrides: Partial<Note> = {}) {
  const page: Note = {
    id: formatPageNoteId(new Uint8Array(PAGE_NOTE_ID_DIGEST_BYTES).fill(9)),
    environmentId: '',
    text: 'Travel',
    details: 'Window seat, always.',
    load: 'on-demand',
    createdAt: Date.UTC(2026, 11, 1),
    updatedAt: Date.UTC(2026, 11, 1),
    generatedBy: 'user',
    readOnly: true,
    ...overrides,
  }
  return page
}

/** A provider holding `notes` that records every write it is asked for, and writes nothing. */
export function recordingProvider(
  notes: readonly Note[],
  results: readonly NoteSearchResult[] = [],
) {
  const writes: string[] = []
  const provider: MemoryProviderShape = {
    kind: 'vault',
    save: (request) =>
      Effect.sync(() => {
        writes.push(`save ${request.note.id}`)
        return { note: request.note, replaced: [] }
      }),
    list: () => Effect.succeed({ notes }),
    search: () => Effect.succeed({ results }),
    delete: (request) =>
      Effect.sync(() => {
        writes.push(`delete ${request.ids.join(',')}`)
        return { deleted: [] }
      }),
    listBySourceSession: () => Effect.succeed({ notes: [] }),
  }
  return { provider, writes }
}
