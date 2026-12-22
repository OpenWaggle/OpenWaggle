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

/**
 * `provider` behind the scrubbing. The wrapper names every member instead of spreading the
 * provider: a spread would copy `kind` once, and the provider coordinator reports the write
 * destination's kind through a getter (ADR 0097).
 */
export function withSecretScrubbing(provider: MemoryProviderShape) {
  const { setLoad, checkSaveTarget } = provider
  const scrubbing: MemoryProviderShape = {
    get kind() {
      return provider.kind
    },
    list: (request) => provider.list(request),
    delete: (request) => provider.delete(request),
    listBySourceSession: (request) => provider.listBySourceSession(request),
    ...(setLoad === undefined ? {} : { setLoad: (request) => setLoad(request) }),
    ...(checkSaveTarget === undefined
      ? {}
      : { checkSaveTarget: (request) => checkSaveTarget(request) }),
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

/** `note` with its text and details scrubbed, naming nothing that was removed. */
function scrubbedNote(note: Note) {
  const scrubbed = scrubNoteSecrets(note)
  logRemoved('a note a provider returned', scrubbed.removed)
  const kept: Note = { ...note, ...scrubbed.content }
  return kept
}

/** A found note with its text, details and passage scrubbed. */
function scrubbedResult(result: NoteSearchResult) {
  const passage = result.passage === undefined ? undefined : scrubSecrets(result.passage)
  if (passage !== undefined) logRemoved('a found passage', passage.removed)
  const scrubbed: NoteSearchResult = {
    ...result,
    note: scrubbedNote(result.note),
    ...(passage === undefined ? {} : { passage: passage.text }),
  }
  return scrubbed
}

/**
 * Scrubs secrets from every note a provider returns before it reaches the agent or a window
 * (ADR 0097, #622 decision 24). An extension provider can hold pages the user wrote, such as their
 * Obsidian vault, with text no save ever scrubbed; Comb's notes were scrubbed on the way in, so it
 * does not need this pass. Object-preserving, like `withSecretScrubbing`.
 */
export function withReturnedNoteScrubbing(provider: MemoryProviderShape) {
  const { setLoad } = provider
  const scrubbing: MemoryProviderShape = {
    get kind() {
      return provider.kind
    },
    save: (request) =>
      provider
        .save(request)
        .pipe(Effect.map((receipt) => ({ ...receipt, note: scrubbedNote(receipt.note) }))),
    delete: (request) => provider.delete(request),
    ...(setLoad === undefined ? {} : { setLoad: (request) => setLoad(request) }),
    list: (request) =>
      provider
        .list(request)
        .pipe(Effect.map((listed) => ({ ...listed, notes: listed.notes.map(scrubbedNote) }))),
    search: (request) =>
      provider
        .search(request)
        .pipe(Effect.map((found) => ({ ...found, results: found.results.map(scrubbedResult) }))),
    listBySourceSession: (request) =>
      provider.listBySourceSession(request).pipe(
        Effect.map(({ notes }) => ({
          notes: notes.map(({ scope, note }) => ({ scope, note: scrubbedNote(note) })),
        })),
      ),
  }
  return scrubbing
}
