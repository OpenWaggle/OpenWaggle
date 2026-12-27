/**
 * Where a write goes when several Memory providers run (ADR 0097). A save names its provider
 * (`providerKey`), or its note's ID or attribution does, or it is new and goes to the write
 * destination. Deletes and pins route by note ID. A read-only provider or note refuses every
 * change with a sentence the agent and the person can read. A note saved into Comb gets a Comb ID
 * when it came with another provider's.
 */
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import {
  formatNoteId,
  isNoteId,
  NOTE_ID_RANDOM_BYTES,
  type Note,
  type NoteId,
  type NoteScope,
} from '../../domain/memory/note'
import { COMB_PROVIDER_KEY, noteProviderOf } from '../../domain/memory/note-provider-ids'
import { createLogger } from '../../logger'
import {
  type DeleteNotesReceipt,
  type DeleteNotesRequest,
  MemoryProviderError,
  MemoryProviderRefusal,
  type SaveNoteRequest,
  type SaveTargetRequest,
  type SetNoteLoadRequest,
} from '../../ports/memory-provider'
import type { CoordinatedMemoryProvider } from '../../ports/memory-providers'
import {
  findProvider,
  type MemoryProviderCoordinatorOptions,
  ownerOf,
  saveDestination,
  usable,
} from './memory-provider-selection'

const logger = createLogger('memory')

function notRunning(id: string) {
  return new MemoryProviderError(
    'unavailable',
    `The provider that holds ${id} is not running, so the note cannot change now.`,
  )
}

function readOnlyProvider(provider: CoordinatedMemoryProvider) {
  return new MemoryProviderError(
    'invalid',
    `${provider.name} is read-only: its notes can be read and searched, but not saved, edited or deleted.`,
  )
}

function writable(options: MemoryProviderCoordinatorOptions, provider: CoordinatedMemoryProvider) {
  return provider.readOnly ? Effect.fail(readOnlyProvider(provider)) : usable(options, provider)
}

/** Whether Comb holds a note with this bare ID (an edit of one, or a record from before). */
function combHolds(options: MemoryProviderCoordinatorOptions, scope: NoteScope, id: NoteId) {
  return options.comb.provider
    .list({ scope, expiry: 'all' })
    .pipe(Effect.map(({ notes }) => notes.some((note) => note.id === id)))
}

/** The provider a save writes to. */
function targetOf(options: MemoryProviderCoordinatorOptions, request: SaveNoteRequest) {
  return Effect.gen(function* () {
    const named = request.providerKey ?? request.note.providerKey
    const reference = noteProviderOf(request.note.id)
    const key =
      named ?? (reference?.providerKey === COMB_PROVIDER_KEY ? undefined : reference?.providerKey)
    if (key !== undefined) {
      const provider = findProvider(options, key)
      if (provider === undefined) return yield* Effect.fail(notRunning(request.note.id))
      return provider
    }
    const destination = yield* saveDestination(options)
    // A new note's ID was just made, so Comb cannot hold it: only a given ID is looked up.
    if (
      destination.key === COMB_PROVIDER_KEY ||
      !isNoteId(request.note.id) ||
      request.newNote === true
    ) {
      return destination
    }
    return (yield* combHolds(options, request.scope, request.note.id)) ? options.comb : destination
  })
}

/** The note as `target` stores it: Comb needs its own kind of ID. */
function noteFor(
  options: MemoryProviderCoordinatorOptions,
  target: CoordinatedMemoryProvider,
  note: Note,
) {
  if (target.key !== COMB_PROVIDER_KEY || isNoteId(note.id)) return note
  const random = (options.randomBytes ?? defaultRandomBytes)(NOTE_ID_RANDOM_BYTES)
  const { readOnly: _readOnly, folder: _folder, openUrl: _openUrl, ...kept } = note
  const combNote: Note = {
    ...kept,
    id: formatNoteId(note.createdAt, random),
    providerKey: COMB_PROVIDER_KEY,
  }
  return combNote
}

function defaultRandomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length))
}

/** The IDs grouped by the provider that holds them; IDs no running provider holds are left out. */
function byOwner(options: MemoryProviderCoordinatorOptions, ids: readonly NoteId[]) {
  const groups = new Map<CoordinatedMemoryProvider, NoteId[]>()
  for (const id of ids) {
    const owner = ownerOf(options, id)
    if (owner === undefined) continue
    groups.set(owner, [...(groups.get(owner) ?? []), id])
  }
  return groups
}

function attributed(provider: CoordinatedMemoryProvider, note: Note) {
  return note.providerKey === provider.key ? note : { ...note, providerKey: provider.key }
}

function keepsScope(provider: CoordinatedMemoryProvider, scope: NoteScope) {
  return provider.scopes.includes(scope.kind)
    ? Effect.void
    : Effect.fail(
        new MemoryProviderError(
          'invalid',
          `${provider.name} does not keep ${scope.kind === 'personal' ? 'Personal' : 'Project'} notes.`,
        ),
      )
}

/**
 * Fails with the real reason a save could not be written, before anything asks the user: the
 * provider the save names, or the write destination, is unknown, not running, read-only or does not
 * keep the scope, or a note it replaces sits in a provider that cannot change.
 */
export function checkSaveTarget(
  options: MemoryProviderCoordinatorOptions,
  request: SaveTargetRequest,
) {
  return Effect.gen(function* () {
    const target =
      request.providerKey === undefined
        ? yield* saveDestination(options)
        : findProvider(options, request.providerKey)
    if (target === undefined) {
      return yield* Effect.fail(
        new MemoryProviderError(
          'unavailable',
          `The provider ${request.providerKey ?? ''} is not running, so a note cannot be saved there.`,
        ),
      )
    }
    yield* writable(options, target)
    yield* keepsScope(target, request.scope)
    for (const owner of byOwner(options, request.replaces ?? []).keys()) {
      if (owner !== target) yield* writable(options, owner)
    }
  })
}

export function saveRouted(options: MemoryProviderCoordinatorOptions, request: SaveNoteRequest) {
  return Effect.gen(function* () {
    const target = yield* writable(options, yield* targetOf(options, request))
    const others = byOwner(options, request.replaces ?? [])
    const own = others.get(target) ?? []
    others.delete(target)
    for (const owner of others.keys()) yield* writable(options, owner)
    const { providerKey: _providerKey, ...forwarded } = request
    const receipt = yield* target.provider.save({
      ...forwarded,
      note: noteFor(options, target, request.note),
      ...(request.replaces === undefined ? {} : { replaces: own }),
    })
    // A note it replaces in another provider goes once the new one is stored. If that delete fails,
    // the new note is already saved, so return the receipt and report the IDs that stayed behind.
    const replaced: NoteId[] = [...receipt.replaced]
    const unremoved: NoteId[] = []
    const refusals: { readonly ids: readonly NoteId[]; readonly message: string }[] = []
    for (const [owner, ids] of others) {
      const outcome = yield* Effect.result(owner.provider.delete({ scope: request.scope, ids }))
      if (Result.isFailure(outcome)) {
        logger.warn(
          'A replaced note in another Memory provider could not be removed after saving',
          {
            providerKey: owner.key,
            count: ids.length,
            error: outcome.failure.message,
          },
        )
        unremoved.push(...ids)
        if (outcome.failure instanceof MemoryProviderRefusal) {
          refusals.push({ ids, message: outcome.failure.message })
        }
        continue
      }
      replaced.push(...outcome.success.deleted)
    }
    // A reason names its notes when others stayed for another reason.
    const unremovedReasons = refusals.map(({ ids, message }) =>
      ids.length === unremoved.length ? message : `${ids.join(', ')}: ${message}`,
    )
    return {
      note: attributed(target, receipt.note),
      replaced,
      ...(unremoved.length === 0 ? {} : { unremoved }),
      ...(unremovedReasons.length === 0 ? {} : { unremovedReasons }),
    }
  })
}

export function deleteRouted(
  options: MemoryProviderCoordinatorOptions,
  request: DeleteNotesRequest,
) {
  return Effect.gen(function* () {
    const deleted: NoteId[] = []
    let failure: MemoryProviderError | undefined
    for (const [owner, ids] of byOwner(options, request.ids)) {
      const removal = writable(options, owner).pipe(
        Effect.andThen(owner.provider.delete({ scope: request.scope, ids })),
      )
      const outcome = yield* Effect.result(removal)
      if (Result.isSuccess(outcome)) deleted.push(...outcome.success.deleted)
      else failure ??= outcome.failure
    }
    if (failure === undefined) return { deleted } satisfies DeleteNotesReceipt
    // Nothing was removed, so the whole delete failed; otherwise the caller must hear what was.
    if (deleted.length === 0) return yield* Effect.fail(failure)
    return { deleted, failure } satisfies DeleteNotesReceipt
  })
}

export function setLoadRouted(
  options: MemoryProviderCoordinatorOptions,
  request: SetNoteLoadRequest,
) {
  return Effect.gen(function* () {
    const owner = ownerOf(options, request.id)
    if (owner === undefined) return yield* Effect.fail(notRunning(request.id))
    yield* usable(options, owner)
    if (owner.provider.setLoad !== undefined) return yield* owner.provider.setLoad(request)
    if (owner.readOnly) return yield* Effect.fail(readOnlyProvider(owner))
    const { notes } = yield* owner.provider.list({ scope: request.scope, expiry: 'all' })
    const note = notes.find((candidate) => candidate.id === request.id)
    if (note === undefined) {
      return yield* Effect.fail(
        new MemoryProviderError('invalid', `${owner.name} no longer holds this note.`),
      )
    }
    if (note.load === request.load) return
    yield* owner.provider.save({ scope: request.scope, note: { ...note, load: request.load } })
  })
}
