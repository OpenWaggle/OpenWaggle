/**
 * An extension's Memory provider (ADR 0097) as OpenWaggle runs it: the SDK's plain promises inside
 * Effect, each call with an `AbortSignal` and a timeout (3 s to list, 5 s to search, 10 s to
 * write), so a slow or broken provider fails one operation and never holds up a Run. Notes come
 * back in OpenWaggle's model: IDs qualified with the provider key, attributed, defaults filled
 * (`load: 'on-demand'`), text and details capped like Comb's, read-only when the provider or the
 * note says so, and scrubbed of secrets. A note that cannot be read is dropped and logged. The
 * host stands in for what the provider leaves out: `listBySourceSession` filters `list`, a
 * provider without `setLoad` gets pins kept in Settings, and one without `getStatus` is ready.
 */
import type { NoteLoadKind } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { withReturnedNoteScrubbing } from '../../application/memory/secret-scrubbing-memory-provider'
import { type NoteId, type NoteScope, PERSONAL_NOTES } from '../../domain/memory/note'
import { noteProviderOf, qualifiedNoteId } from '../../domain/memory/note-provider-ids'
import type { RegisteredExtensionMemoryProvider } from '../../ports/extension-memory-provider-registry'
import {
  type ListNotesRequest,
  MemoryProviderError,
  type MemoryProviderShape,
  type SaveNoteRequest,
} from '../../ports/memory-provider'
import {
  type CoordinatedMemoryProvider,
  type MemoryHostPinsShape,
  memoryPinSetKey,
} from '../../ports/memory-providers'
import {
  callProvider,
  EXTENSION_MEMORY_TIMEOUTS,
  type ExtensionMemoryContext,
  type ExtensionMemoryTimeouts,
  providerStatus,
} from './extension-memory-calls'
import {
  noteOf,
  notesOf,
  rawIdOf,
  searchResultOf,
  withPins,
  writeNoteOf,
} from './extension-memory-notes'

export interface ExtensionMemoryProviderOptions {
  readonly registered: RegisteredExtensionMemoryProvider
  /** Pins for a provider without `setLoad`; without it, such a provider's notes cannot be pinned. */
  readonly hostPins?: MemoryHostPinsShape
  readonly timeouts?: Partial<ExtensionMemoryTimeouts>
}

type Context = ExtensionMemoryContext

function sourceOf(context: Context) {
  return { key: context.key, readOnly: context.definition.readOnly === true }
}

function supports(context: Context, scope: NoteScope) {
  return context.definition.scopes.includes(scope.kind)
}

function pinsFor(context: Context, scope: NoteScope) {
  if (context.definition.setLoad !== undefined || context.hostPins === undefined) {
    return Effect.succeed(new Map<string, NoteLoadKind>())
  }
  return context.hostPins
    .read(context.key)
    .pipe(Effect.map((pins) => pins.get(memoryPinSetKey(scope)) ?? new Map<string, NoteLoadKind>()))
}

function listNotes(context: Context, request: ListNotesRequest) {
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
    )
    const notes = withPins(notesOf(sourceOf(context), listed.notes), pins)
    return {
      notes:
        request.load === undefined ? notes : notes.filter((note) => note.load === request.load),
    }
  })
}

function writable(context: Context) {
  const { definition } = context
  if (definition.readOnly === true) {
    return Effect.fail(
      new MemoryProviderError('invalid', `${context.name} is read-only: its notes cannot change.`),
    )
  }
  return Effect.succeed(definition)
}

/** Refuses a write that would change a note the provider marks read-only. */
function refuseReadOnlyNotes(context: Context, scope: NoteScope, ids: readonly string[]) {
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
function keepPinInStep(context: Context, request: SaveNoteRequest) {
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

function saveNote(context: Context, request: SaveNoteRequest) {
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

function deleteNotes(context: Context, scope: NoteScope, ids: readonly NoteId[]) {
  return Effect.gen(function* () {
    const definition = yield* writable(context)
    if (ids.length === 0 || !supports(context, scope)) return { deleted: [] }
    yield* refuseReadOnlyNotes(context, scope, ids)
    const result = yield* callProvider(
      context,
      'delete the notes',
      context.timeouts.writeMs,
      (signal) => definition.delete({ scope, ids: ids.map(rawIdOf), signal }),
    )
    const deleted: NoteId[] = result.deleted.map((id) => qualifiedNoteId(context.key, id))
    return { deleted }
  })
}

function listBySourceSession(context: Context, sourceSessionId: string, scope?: NoteScope) {
  const { definition } = context
  if (definition.listBySourceSession !== undefined) {
    const own = definition.listBySourceSession
    return callProvider(context, 'list the notes of a Session', context.timeouts.listMs, (signal) =>
      own({ sourceSessionId, ...(scope === undefined ? {} : { scope }), signal }),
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

function setLoad(context: Context, scope: NoteScope, id: NoteId, load: NoteLoadKind) {
  return Effect.gen(function* () {
    const { definition, hostPins } = context
    if (definition.setLoad !== undefined) {
      const own = definition.setLoad
      return yield* callProvider(context, 'pin the note', context.timeouts.writeMs, (signal) =>
        own({ scope, id: rawIdOf(id), load, signal }),
      )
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

/** An extension's provider, ready for the coordinator. */
export function createExtensionMemoryProvider(options: ExtensionMemoryProviderOptions) {
  const { registered } = options
  const context: Context = {
    key: registered.key,
    name: registered.definition.name,
    definition: registered.definition,
    ...(options.hostPins === undefined ? {} : { hostPins: options.hostPins }),
    timeouts: { ...EXTENSION_MEMORY_TIMEOUTS, ...options.timeouts },
  }
  const provider: MemoryProviderShape = {
    kind: 'extension',
    list: (request) => listNotes(context, request),
    search: (request) =>
      Effect.gen(function* () {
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
        )
        const results = found.results.flatMap((result) =>
          searchResultOf(sourceOf(context), result, pins),
        )
        return { results: request.limit === undefined ? results : results.slice(0, request.limit) }
      }),
    save: (request) => saveNote(context, request),
    delete: (request) => deleteNotes(context, request.scope, request.ids),
    listBySourceSession: (request) =>
      listBySourceSession(context, request.sourceSessionId, request.scope),
    setLoad: (request) => setLoad(context, request.scope, request.id, request.load),
  }
  const coordinated: CoordinatedMemoryProvider = {
    key: registered.key,
    name: registered.definition.name,
    ...(registered.definition.description === undefined
      ? {}
      : { description: registered.definition.description }),
    extensionId: registered.extensionId,
    readOnly: registered.definition.readOnly === true,
    storageKind: registered.definition.storageKind,
    scopes: registered.definition.scopes,
    ...(registered.definition.settingsSectionId === undefined
      ? {}
      : { settingsSectionId: registered.definition.settingsSectionId }),
    provider: withReturnedNoteScrubbing(provider),
    status: () => providerStatus(context),
  }
  return coordinated
}
