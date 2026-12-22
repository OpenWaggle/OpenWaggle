/**
 * The write side of an extension's Memory provider as the Host runs it (ADR 0097): `save`,
 * `delete` and pinning. A note OpenWaggle read is normalized and capped, so it never goes back to
 * a provider through `save` to pin it: a provider without `setLoad` gets a host pin instead.
 */
import type { NoteLoadKind } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import type { NoteId, NoteScope } from '../../domain/memory/note'
import { noteProviderOf, qualifiedNoteId } from '../../domain/memory/note-provider-ids'
import { MemoryProviderError, type SaveNoteRequest } from '../../ports/memory-provider'
import { callProvider, type ExtensionMemoryContext } from './extension-memory-calls'
import { noteOf, rawIdOf, writeNoteOf } from './extension-memory-notes'
import {
  deleteAnswerSchema,
  saveAnswerSchema,
  unreadAnswerSchema,
} from './extension-memory-results'
import { listNotes, pinsFor, sourceOf, supports } from './extension-memory-reads'

type Context = ExtensionMemoryContext

export function writable(context: Context) {
  const { definition } = context
  if (definition.readOnly === true) {
    return Effect.fail(
      new MemoryProviderError('invalid', `${context.name} is read-only: its notes cannot change.`),
    )
  }
  return Effect.succeed(definition)
}

/** Refuses a write that would change a note the provider marks read-only. */
export function refuseReadOnlyNotes(context: Context, scope: NoteScope, ids: readonly string[]) {
  return Effect.gen(function* () {
    if (ids.length === 0) return
    const { notes } = yield* listNotes(context, { scope, expiry: 'all' })
    const named = new Set(ids)
    const readOnly = notes.filter((note) => note.readOnly === true && named.has(note.id))
    if (readOnly.length > 0) {
      return yield* Effect.fail(
        new MemoryProviderError(
          'invalid',
          `${readOnly.map((note) => note.text).join(', ')} cannot be changed: ${context.name} keeps ${readOnly.length === 1 ? 'it' : 'them'} read-only.`,
        ),
      )
    }
  })
}

/**
 * A save with its own load kind overrules a host pin the note had, so the pin does not bring back
 * a kind the save just replaced.
 */
export function keepPinInStep(context: Context, request: SaveNoteRequest) {
  return Effect.gen(function* () {
    if (context.definition.setLoad !== undefined || context.hostPins === undefined) return
    const rawId = rawIdOf(request.note.id)
    const pins = yield* pinsFor(context, request.scope)
    const pinned = pins.get(rawId)
    if (pinned !== undefined && pinned !== request.note.load) {
      yield* context.hostPins.write(context.key, request.scope, rawId, request.note.load)
    }
  }).pipe(Effect.catch(() => Effect.void))
}

export function saveNote(context: Context, request: SaveNoteRequest) {
  return Effect.gen(function* () {
    const definition = yield* writable(context)
    if (!supports(context, request.scope)) {
      return yield* Effect.fail(
        new MemoryProviderError('invalid', `${context.name} does not keep these notes.`),
      )
    }
    const replaces = request.replaces ?? []
    const own = noteProviderOf(request.note.id)?.providerKey === context.key
    yield* refuseReadOnlyNotes(
      context,
      request.scope,
      own ? [request.note.id, ...replaces] : replaces,
    )
    const saved = yield* callProvider(
      context,
      'save the note',
      context.timeouts.writeMs,
      (signal) =>
        definition.save({
          scope: request.scope,
          note: writeNoteOf(request.note),
          ...(replaces.length === 0 ? {} : { replaces: replaces.map(rawIdOf) }),
          ...(request.movedFrom === undefined ? {} : { movedFrom: request.movedFrom }),
          signal,
        }),
      saveAnswerSchema,
    )
    const note = noteOf(sourceOf(context), saved.note)
    if (note === null) {
      return yield* Effect.fail(
        new MemoryProviderError('invalid', `${context.name} saved a note OpenWaggle cannot read.`),
      )
    }
    const replaced: NoteId[] = saved.replaced.map((id) => qualifiedNoteId(context.key, id))
    if (own) yield* keepPinInStep(context, request)
    return { note, replaced }
  })
}

export function deleteNotes(context: Context, scope: NoteScope, ids: readonly NoteId[]) {
  return Effect.gen(function* () {
    const definition = yield* writable(context)
    if (ids.length === 0 || !supports(context, scope)) return { deleted: [] }
    yield* refuseReadOnlyNotes(context, scope, ids)
    const result = yield* callProvider(
      context,
      'delete the notes',
      context.timeouts.writeMs,
      (signal) => definition.delete({ scope, ids: ids.map(rawIdOf), signal }),
      deleteAnswerSchema,
    )
    const deleted: NoteId[] = result.deleted.map((id) => qualifiedNoteId(context.key, id))
    return { deleted }
  })
}

export function setLoad(context: Context, scope: NoteScope, id: NoteId, load: NoteLoadKind) {
  return Effect.gen(function* () {
    const { definition, hostPins } = context
    if (definition.setLoad !== undefined) {
      const own = definition.setLoad
      return yield* callProvider(
        context,
        'pin the note',
        context.timeouts.writeMs,
        (signal) => own({ scope, id: rawIdOf(id), load, signal }),
        unreadAnswerSchema,
      ).pipe(Effect.asVoid)
    }
    const { notes } = yield* listNotes(context, { scope, expiry: 'all' })
    const note = notes.find((candidate) => candidate.id === id)
    if (note === undefined) {
      return yield* Effect.fail(
        new MemoryProviderError('invalid', `${context.name} no longer holds this note.`),
      )
    }
    // OpenWaggle's note is normalized and capped, so it never goes back through `save`: a pin on
    // a provider without `setLoad` is only ever a host pin, never a rewrite of the provider's note.
    if (hostPins === undefined) {
      return yield* Effect.fail(
        new MemoryProviderError('invalid', `${context.name} cannot pin its notes.`),
      )
    }
    yield* hostPins.write(context.key, scope, rawIdOf(id), load)
  })
}
