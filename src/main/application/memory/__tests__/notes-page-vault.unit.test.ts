import { fromPartial } from '@total-typescript/shoehorn'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { formatPageNoteId, PAGE_NOTE_ID_DIGEST_BYTES } from '../../../domain/memory/note'
import { noteOpeningTokens } from '../../../domain/memory/notes-page-groups'
import { MemoryProvider } from '../../../ports/memory-provider'
import { SessionRepository } from '../../../ports/session-repository'
import { SettingsService } from '../../../services/settings-service'
import { listMemoryNotesPage } from '../notes-page'
import { recordingProvider, userPage } from './read-only-pages.test-support'

const NOW = Date.UTC(2026, 11, 17, 12)

describe('the notes page of a vault', () => {
  // PR #650 review: every page of a large vault reached Settings whole, as its details.
  it("sends a user's page as a short preview, cut at a word, while a pinned one counts whole", async () => {
    const words = Array.from({ length: 200 }, (_, index) => `word${String(index)}`).join(' ')
    const pinned = userPage({
      id: formatPageNoteId(new Uint8Array(PAGE_NOTE_ID_DIGEST_BYTES).fill(8)),
      text: 'About me',
      details: words,
      load: 'always',
    })
    const searched = userPage({ details: words })
    const short = userPage({
      id: formatPageNoteId(new Uint8Array(PAGE_NOTE_ID_DIGEST_BYTES).fill(7)),
      text: 'Short',
      details: 'Window seat.',
    })
    const { provider } = recordingProvider([pinned, searched, short])
    const layer = Layer.mergeAll(
      Layer.succeed(MemoryProvider, provider),
      Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) })),
      Layer.succeed(SessionRepository, fromPartial({ listByIds: () => Effect.succeed([]) })),
    )

    const page = await Effect.runPromise(
      Effect.provide(listMemoryNotesPage({ kind: 'personal' }, NOW), layer),
    )
    if (page.kind !== 'loaded') throw new Error('Expected the page')

    const previews = [...page.alwaysLoaded.notes, ...page.onDemand].map((note) => note.details)
    for (const preview of previews.slice(0, 2)) {
      expect(preview?.length).toBeLessThanOrEqual(300)
      expect(preview).toMatch(/ word\d+…$/)
      expect(words.startsWith(preview?.slice(0, -1) ?? '')).toBe(true)
    }
    expect(previews[2]).toBe('Window seat.')
    expect(page.alwaysLoaded.tokens).toBe(noteOpeningTokens(pinned))
    expect(page.alwaysLoaded.notes[0]?.tokens).toBe(noteOpeningTokens(pinned))
  })
})
