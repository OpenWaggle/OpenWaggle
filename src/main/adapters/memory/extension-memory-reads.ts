/**
 * The read side of an extension's Memory provider as the Host runs it (ADR 0097): `list`, `search`
 * and the Session lookup, over the SDK's promises (`extension-memory-calls.ts`), notes read into
 * OpenWaggle's model (`extension-memory-notes.ts`) and host pins put in for a provider that
 * cannot pin.
 */
import type { NoteLoadKind } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { type NoteScope, PERSONAL_NOTES } from '../../domain/memory/note'
import type { ListNotesRequest, SearchNotesRequest } from '../../ports/memory-provider'
import { memoryPinSetKey } from '../../ports/memory-providers'
import { callProvider, type ExtensionMemoryContext } from './extension-memory-calls'
import {
  listAnswerSchema,
  searchAnswerSchema,
  sourceSessionAnswerSchema,
} from './extension-memory-results'
import { noteOf, notesOf, rawIdOf, searchResultOf, withPins } from './extension-memory-notes'

type Context = ExtensionMemoryContext

export function sourceOf(context: Context) {
  return { key: context.key, readOnly: context.definition.readOnly === true }
}

export function supports(context: Context, scope: NoteScope) {
  return context.definition.scopes.includes(scope.kind)
}

export function pinsFor(context: Context, scope: NoteScope) {
  if (context.definition.setLoad !== undefined || context.hostPins === undefined) {
    return Effect.succeed(new Map<string, NoteLoadKind>())
  }
  return context.hostPins
    .read(context.key)
    .pipe(Effect.map((pins) => pins.get(memoryPinSetKey(scope)) ?? new Map<string, NoteLoadKind>()))
}

export function listNotes(context: Context, request: ListNotesRequest) {
  return Effect.gen(function* () {
    if (!supports(context, request.scope)) return { notes: [] }
    const pins = yield* pinsFor(context, request.scope)
    // With pins kept here, the provider's own load kinds are not the final ones.
    const askedLoad = pins.size === 0 ? request.load : undefined
    const listed = yield* callProvider(
      context,
      'list its notes',
      context.timeouts.listMs,
      (signal) =>
        context.definition.list({
          scope: request.scope,
          ...(askedLoad === undefined ? {} : { load: askedLoad }),
          ...(request.expiry === undefined ? {} : { expiry: request.expiry }),
          signal,
        }),
      listAnswerSchema,
    )
    const read = notesOf(sourceOf(context), listed.notes)
    // A listing of every note shows which pins are left over; a narrower one could not tell a lost
    // note from an expired one. A failed prune loses nothing, so it never fails the listing.
    if (pins.size > 0 && request.expiry === 'all' && context.hostPins !== undefined) {
      yield* context.hostPins
        .prune(context.key, request.scope, new Set(read.map((note) => rawIdOf(note.id))))
        .pipe(Effect.catch(() => Effect.void))
    }
    const notes = withPins(read, pins)
    return {
      notes:
        request.load === undefined ? notes : notes.filter((note) => note.load === request.load),
    }
  })
}

export function listBySourceSession(context: Context, sourceSessionId: string, scope?: NoteScope) {
  const { definition } = context
  if (definition.listBySourceSession !== undefined) {
    const own = definition.listBySourceSession
    return callProvider(
      context,
      'list the notes of a Session',
      context.timeouts.listMs,
      (signal) => own({ sourceSessionId, ...(scope === undefined ? {} : { scope }), signal }),
      sourceSessionAnswerSchema,
    ).pipe(
      Effect.map(({ notes }) => ({
        notes: notes.flatMap((entry) => {
          const note = noteOf(sourceOf(context), entry.note)
          return note === null ? [] : [{ scope: entry.scope, note }]
        }),
      })),
    )
  }
  // The host's fallback: the scope asked for, or Personal notes, whose path needs no project.
  const listed = scope ?? PERSONAL_NOTES
  return listNotes(context, { scope: listed, expiry: 'all' }).pipe(
    Effect.map(({ notes }) => ({
      notes: notes
        .filter((note) => note.sourceSessionId === sourceSessionId)
        .map((note) => ({ scope: listed, note })),
    })),
  )
}

export function searchNotes(context: Context, request: SearchNotesRequest) {
  return Effect.gen(function* () {
    if (!supports(context, request.scope)) return { results: [] }
    const pins = yield* pinsFor(context, request.scope)
    const found = yield* callProvider(
      context,
      'search its notes',
      context.timeouts.searchMs,
      (signal) =>
        context.definition.search({
          scope: request.scope,
          query: request.query,
          ...(request.limit === undefined ? {} : { limit: request.limit }),
          signal,
        }),
      searchAnswerSchema,
    )
    const results = found.results.flatMap((result) =>
      searchResultOf(sourceOf(context), result, pins),
    )
    return { results: request.limit === undefined ? results : results.slice(0, request.limit) }
  })
}
