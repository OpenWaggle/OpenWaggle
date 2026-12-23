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
} from './extension-memory-calls'
import { noteOf, notesOf, rawIdOf, searchResultOf, withPins } from './extension-memory-notes'

type Context = ExtensionMemoryContext

/** A pinned ID must be absent from this many consecutive clean full listings before its pin is pruned. */
const PIN_PRUNE_MIN_CONSECUTIVE_MISSES = 2

function pinMissBucketKey(providerKey: string, scope: NoteScope) {
  return `${providerKey}\0${memoryPinSetKey(scope)}`
}

/**
 * Updates consecutive miss counts for `pins` on one clean, non-empty full listing and prunes only
 * IDs absent for at least `PIN_PRUNE_MIN_CONSECUTIVE_MISSES` consecutive full listings.
 */
function pruneMissingPins(
  context: Context,
  scope: NoteScope,
  pins: ReadonlyMap<string, NoteLoadKind>,
  presentIds: ReadonlySet<string>,
) {
  const { hostPins } = context
  if (hostPins === undefined) return Effect.void
  const bucketKey = pinMissBucketKey(context.key, scope)
  let misses = context.pinMisses.get(bucketKey)
  if (misses === undefined) {
    misses = new Map<string, number>()
    context.pinMisses.set(bucketKey, misses)
  }
  for (const rawId of [...misses.keys()]) {
    if (presentIds.has(rawId) || !pins.has(rawId)) misses.delete(rawId)
  }
  const keepIds = new Set(presentIds)
  const toPrune: string[] = []
  for (const rawId of pins.keys()) {
    if (presentIds.has(rawId)) continue
    const nextCount = (misses.get(rawId) ?? 0) + 1
    if (nextCount >= PIN_PRUNE_MIN_CONSECUTIVE_MISSES) {
      toPrune.push(rawId)
    } else {
      misses.set(rawId, nextCount)
      keepIds.add(rawId)
    }
  }
  if (misses.size === 0) context.pinMisses.delete(bucketKey)
  if (toPrune.length === 0) return Effect.void
  return hostPins.prune(context.key, scope, keepIds).pipe(
    Effect.tap(() =>
      Effect.sync(() => {
        for (const rawId of toPrune) misses.delete(rawId)
        if (misses.size === 0) context.pinMisses.delete(bucketKey)
      }),
    ),
    Effect.catch(() => Effect.void),
  )
}

export function sourceOf(context: Context) {
  return {
    key: context.key,
    readOnly: context.definition.readOnly === true,
    ...(context.openUrlSchemes === undefined ? {} : { openUrlSchemes: context.openUrlSchemes }),
  }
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
    // Prune only when every returned note decoded and the listing is non-empty, and only after an
    // ID is missing across consecutive full listings, so one transient empty or corrupt read never
    // wipes user pins. A failed prune loses nothing, so it never fails the listing.
    if (pins.size === 0) {
      context.pinMisses.delete(pinMissBucketKey(context.key, request.scope))
    }
    const cleanFullList =
      pins.size > 0 &&
      request.expiry === 'all' &&
      read.length > 0 &&
      read.length === listed.notes.length
    if (cleanFullList) {
      yield* pruneMissingPins(
        context,
        request.scope,
        pins,
        new Set(read.map((note) => rawIdOf(note.id))),
      )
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
