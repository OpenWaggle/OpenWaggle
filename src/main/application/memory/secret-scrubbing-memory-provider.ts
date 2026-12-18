/**
 * The Memory provider every caller in OpenWaggle uses: the active provider, Comb included, behind a
 * wrapper that scrubs secrets from what leaves for it (#622 decision 6). A saved note's text and
 * details and the words of a search are scrubbed; listing and deleting send only IDs and scopes.
 * Callers that tell the agent what was removed (`save_note`) scrub first themselves, so this pass
 * finds nothing left; it holds for every other caller and every provider.
 *
 * Only text the save changes is scrubbed. The provider already holds a note's stored text and
 * details, so a pin, an unpin or a move that sends them back unchanged keeps them as they are,
 * even when a hand-edited note matches a secret rule.
 */
import * as Effect from 'effect/Effect'
import type { Note } from '../../domain/memory/note'
import {
  scrubNoteSecrets,
  scrubSecrets,
  type NoteSecretKind,
  type ScrubbedText,
} from '../../domain/memory/note-secrets'
import { createLogger } from '../../logger'
import type {
  MemoryProviderShape,
  NoteSearchResult,
  SaveNoteRequest,
} from '../../ports/memory-provider'

const logger = createLogger('memory')

/** Names the kinds only: a secret's value is never logged. */
function logRemoved(what: string, removed: readonly NoteSecretKind[]) {
  if (removed.length === 0) return
  logger.info(`Secrets removed from ${what} before the Memory provider`, { removed })
}

/** The note the provider holds with the request's ID, where the save writes it or moves it from. */
function storedNote(provider: MemoryProviderShape, request: SaveNoteRequest) {
  return provider
    .list({ scope: request.movedFrom ?? request.scope, expiry: 'all' })
    .pipe(Effect.map(({ notes }) => notes.find((note) => note.id === request.note.id)))
}

/** `text` scrubbed, unless the stored note already holds it as it is. */
function scrubIfChanged(text: string, stored: string | undefined) {
  const kept: ScrubbedText = { text, removed: [] }
  return text === stored ? kept : scrubSecrets(text)
}

/** The note to save: its text and details scrubbed, except those the stored note already holds. */
function scrubChanged(note: Note, stored: Note | undefined) {
  const text = scrubIfChanged(note.text, stored?.text)
  const details =
    note.details === undefined ? undefined : scrubIfChanged(note.details, stored?.details)
  const saved: Note = {
    ...note,
    text: text.text,
    ...(details === undefined ? {} : { details: details.text }),
  }
  const removed = [...new Set([...text.removed, ...(details?.removed ?? [])])]
  return { note: saved, removed }
}

export function withSecretScrubbing(provider: MemoryProviderShape) {
  const scrubbing: MemoryProviderShape = {
    ...provider,
    save: (request) =>
      Effect.gen(function* () {
        // Nothing to remove, so nothing to compare: most saves read no stored note.
        const holdsSecrets = scrubNoteSecrets(request.note).removed.length > 0
        if (!holdsSecrets) return yield* provider.save(request)
        const changed = scrubChanged(request.note, yield* storedNote(provider, request))
        logRemoved('a note', changed.removed)
        return yield* provider.save({ ...request, note: changed.note })
      }),
    search: (request) =>
      Effect.suspend(() => {
        const query = scrubSecrets(request.query)
        logRemoved('a note search', query.removed)
        return provider.search({ ...request, query: query.text })
      }),
  }
  return scrubbing
}

/** A found note with its text, details and passage scrubbed, naming nothing that was removed. */
function scrubbedResult(result: NoteSearchResult) {
  const { note, passage } = result
  const text = scrubSecrets(note.text)
  const details = note.details === undefined ? undefined : scrubSecrets(note.details)
  const scrubbedPassage = passage === undefined ? undefined : scrubSecrets(passage)
  logRemoved('a found note', [
    ...new Set([...text.removed, ...(details?.removed ?? []), ...(scrubbedPassage?.removed ?? [])]),
  ])
  const scrubbed: NoteSearchResult = {
    ...result,
    note: { ...note, text: text.text, ...(details === undefined ? {} : { details: details.text }) },
    ...(scrubbedPassage === undefined ? {} : { passage: scrubbedPassage.text }),
  }
  return scrubbed
}

/**
 * Scrubs secrets from what a search finds before it reaches the agent (#622 decision 24). A
 * provider that holds pages the user wrote, such as their Obsidian vault, can return text no save
 * ever scrubbed; Comb's notes were scrubbed on the way in, so it does not need this pass.
 */
export function withSearchResultScrubbing(provider: MemoryProviderShape) {
  const scrubbing: MemoryProviderShape = {
    ...provider,
    search: (request) =>
      provider
        .search(request)
        .pipe(Effect.map(({ results }) => ({ results: results.map(scrubbedResult) }))),
  }
  return scrubbing
}
