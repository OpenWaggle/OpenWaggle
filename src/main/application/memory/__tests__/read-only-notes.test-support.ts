import * as Effect from 'effect/Effect'
import { type Note } from '../../../domain/memory/note'
import { qualifiedNoteId } from '../../../domain/memory/note-provider-ids'
import type { MemoryProviderShape, NoteSearchResult } from '../../../ports/memory-provider'

export const VAULT_PROVIDER_KEY = 'ext:obsidian/vault'

/** A page the user wrote in their vault, as an extension provider returns it through the Host. */
export function userPage(overrides: Partial<Note> = {}) {
  const page: Note = {
    id: qualifiedNoteId(VAULT_PROVIDER_KEY, 'Travel.md'),
    environmentId: '',
    text: 'Travel',
    details: 'Window seat, always.',
    load: 'on-demand',
    createdAt: Date.UTC(2026, 11, 1),
    updatedAt: Date.UTC(2026, 11, 1),
    generatedBy: 'user',
    providerKey: VAULT_PROVIDER_KEY,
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
    kind: 'extension',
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
