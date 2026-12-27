/**
 * An extension's Memory provider (ADR 0097) as OpenWaggle runs it: the write side (`save`, `delete`,
 * `setLoad`) and `createExtensionMemoryProvider` wiring reads, writes, timeouts, and secret
 * scrubbing into a `CoordinatedMemoryProvider`.
 */
import type { NoteLoadKind } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import { withReturnedNoteScrubbing } from '../../application/memory/secret-scrubbing-memory-provider'
import type { NoteId, NoteScope } from '../../domain/memory/note'
import { noteProviderOf, qualifiedNoteId } from '../../domain/memory/note-provider-ids'
import type { RegisteredExtensionMemoryProvider } from '../../ports/extension-host-capabilities'
import {
  MemoryProviderError,
  MemoryProviderRefusal,
  type MemoryProviderShape,
  type SaveNoteRequest,
} from '../../ports/memory-provider'
import type { CoordinatedMemoryProvider, MemoryHostPinsShape } from '../../ports/memory-providers'
import {
  callProviderWrite,
  deleteAnswerSchema,
  EXTENSION_MEMORY_TIMEOUTS,
  type ExtensionMemoryContext,
  type ExtensionMemoryTimeouts,
  providerStatus,
  saveAnswerSchema,
  unreadAnswerSchema,
} from './extension-memory-calls'
import { noteOf, rawIdOf, writeNoteOf } from './extension-memory-notes'
import {
  listBySourceSession,
  listNotes,
  pinsFor,
  searchNotes,
  sourceOf,
  supports,
} from './extension-memory-reads'

export interface ExtensionMemoryProviderOptions {
  readonly registered: RegisteredExtensionMemoryProvider
  /** Pins for a provider without `setLoad`; without it, such a provider's notes cannot be pinned. */
  readonly hostPins?: MemoryHostPinsShape
  readonly timeouts?: Partial<ExtensionMemoryTimeouts>
}

type Context = ExtensionMemoryContext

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
        // It quotes the provider's notes, so a Run that reads it has read outside content.
        new MemoryProviderRefusal(
          `${readOnly.map((note) => note.text).join(', ')} cannot be changed: ${context.name} keeps ${readOnly.length === 1 ? 'it' : 'them'} read-only.`,
        ),
      )
    }
  })
}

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
    const saved = yield* callProviderWrite(
      context,
      'save the note',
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

function deleteNotes(context: Context, scope: NoteScope, ids: readonly NoteId[]) {
  return Effect.gen(function* () {
    const definition = yield* writable(context)
    if (ids.length === 0 || !supports(context, scope)) return { deleted: [] }
    yield* refuseReadOnlyNotes(context, scope, ids)
    const result = yield* callProviderWrite(
      context,
      'delete the notes',
      (signal) => definition.delete({ scope, ids: ids.map(rawIdOf), signal }),
      deleteAnswerSchema,
    )
    const deleted: NoteId[] = result.deleted.map((id) => qualifiedNoteId(context.key, id))
    return { deleted }
  })
}

function setLoad(context: Context, scope: NoteScope, id: NoteId, load: NoteLoadKind) {
  return Effect.gen(function* () {
    const { definition, hostPins } = context
    if (definition.setLoad !== undefined) {
      const own = definition.setLoad
      return yield* callProviderWrite(
        context,
        'pin the note',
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
    ...(registered.openUrlSchemes === undefined
      ? {}
      : { openUrlSchemes: registered.openUrlSchemes }),
    ...(options.hostPins === undefined ? {} : { hostPins: options.hostPins }),
    pinMisses: new Map(),
    timeouts: { ...EXTENSION_MEMORY_TIMEOUTS, ...options.timeouts },
  }
  const provider: MemoryProviderShape = {
    kind: 'extension',
    list: (request) => listNotes(context, request),
    search: (request) => searchNotes(context, request),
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
    extensionName: registered.extensionName,
    ...(registered.openUrlSchemes === undefined
      ? {}
      : { openUrlSchemes: registered.openUrlSchemes }),
    readOnly: registered.definition.readOnly === true,
    storageKind: registered.definition.storageKind,
    scopes: registered.definition.scopes,
    ...(registered.packageScope === 'project' && registered.projectPath !== undefined
      ? { projectPath: registered.projectPath }
      : {}),
    ...(registered.definition.settingsSectionId === undefined
      ? {}
      : { settingsSectionId: registered.definition.settingsSectionId }),
    provider: withReturnedNoteScrubbing(provider),
    status: () => providerStatus(context),
  }
  return coordinated
}
