/**
 * The notes a Session saved, when the person deletes it (#622 decisions 9 and 20). The delete
 * confirmation lists them, and the notes stay unless the person ticks "Also delete the N notes this
 * Chat saved". Deleting them goes through the Memory provider and is no Session's own write, so
 * every open Session that read them gets an update at its next message (decision 3). What a
 * Session was shown of its notes goes with the Session, always. Nothing here fails a deletion: a
 * store that cannot be reached keeps its notes and says why. The Memory page counts the notes
 * deleted this way with the ones deleted there (decision 18).
 */
import type { SavedNotesDeletion, SessionSavedNote } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'
import type { NoteId, NoteScope } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import { MemoryProvider, type MemoryProviderShape } from '../../ports/memory-provider'
import { SeenNotesStore } from '../../ports/seen-notes-store'
import { StoppedUndosStore } from '../../ports/stopped-undos-store'
import { recordMemoryActivity } from './memory-activity'

const logger = createLogger('memory')

interface ScopedNoteIds {
  readonly scope: NoteScope
  readonly ids: NoteId[]
}

function scopeKey(scope: NoteScope) {
  return scope.kind === 'personal' ? 'personal' : `project:${scope.projectPath}`
}

function savedBy(provider: MemoryProviderShape, sessionIds: readonly string[]) {
  return Effect.forEach(
    [...new Set(sessionIds)],
    (sessionId) =>
      provider
        .listBySourceSession({ sourceSessionId: sessionId })
        .pipe(
          Effect.map(({ notes }) =>
            notes.map(({ scope, note }) => ({ sessionId, scope, note }) as const),
          ),
        ),
    { concurrency: 1 },
  ).pipe(Effect.map((perSession) => perSession.flat()))
}

/**
 * Every note these Sessions saved, in every scope the provider holds, oldest first per Session.
 * None without a provider, or when it cannot be read: the confirmation then offers nothing to
 * delete, and the notes stay.
 */
export function listSessionSavedNotes(sessionIds: readonly string[]) {
  return Effect.gen(function* () {
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider)) return []
    const found = yield* savedBy(provider.value, sessionIds).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn('Could not list the notes a Session saved', { error: error.message })
          return []
        }),
      ),
    )
    return found.map(({ sessionId, scope, note }) => {
      const listed: SessionSavedNote = {
        sessionId,
        noteId: note.id,
        scope: scope.kind,
        text: note.text,
      }
      return listed
    })
  })
}

/**
 * Deletes every note these deleted Sessions saved, after the person asked for it. Listed again
 * here rather than taken from the window, so a note in a scope the window never saw goes too.
 */
export function deleteSessionSavedNotes(sessionIds: readonly string[]) {
  return Effect.gen(function* () {
    const provider = yield* Effect.serviceOption(MemoryProvider)
    if (Option.isNone(provider) || sessionIds.length === 0) {
      return { deleted: 0 } satisfies SavedNotesDeletion
    }
    const store = provider.value
    const listed = yield* Effect.result(savedBy(store, sessionIds))
    if (Result.isFailure(listed)) {
      logger.warn('Could not list the notes of a deleted Session', {
        error: listed.failure.message,
      })
      return { deleted: 0, failure: listed.failure.message } satisfies SavedNotesDeletion
    }
    const byScope = new Map<string, ScopedNoteIds>()
    for (const { scope, note } of listed.success) {
      const key = scopeKey(scope)
      const entry = byScope.get(key) ?? { scope, ids: [] }
      entry.ids.push(note.id)
      byScope.set(key, entry)
    }
    let deleted = 0
    let failure: string | undefined
    for (const { scope, ids } of byScope.values()) {
      const outcome = yield* Effect.result(store.delete({ scope, ids }))
      if (Result.isSuccess(outcome)) {
        deleted += outcome.success.deleted.length
        yield* recordMemoryActivity('deleted', outcome.success.deleted)
        if (outcome.success.failure === undefined) continue
      }
      const reason = (Result.isFailure(outcome) ? outcome.failure : outcome.success.failure)
        ?.message
      logger.warn('Could not delete the notes of a deleted Session', { error: reason })
      failure ??= reason
    }
    return (failure === undefined ? { deleted } : { deleted, failure }) satisfies SavedNotesDeletion
  })
}

/**
 * Forgets what a deleted Session was shown of its notes (decision 3's record), and the Undos of
 * its note changes that stopped partway. Every deletion does it, whatever happens to the notes; a
 * record that stays is only a stray entry.
 */
export function forgetSeenNotes(sessionId: string) {
  const warn = (what: string) => (error: Error) =>
    Effect.sync(() => logger.warn(what, { sessionId, error: error.message }))
  return Effect.gen(function* () {
    const seen = yield* Effect.serviceOption(SeenNotesStore)
    if (Option.isSome(seen)) {
      yield* seen.value
        .remove(sessionId)
        .pipe(Effect.catch(warn('Could not forget the notes a deleted Session was shown')))
    }
    const stopped = yield* Effect.serviceOption(StoppedUndosStore)
    if (Option.isSome(stopped)) {
      yield* stopped.value
        .forgetSession(sessionId)
        .pipe(Effect.catch(warn('Could not forget the stopped Undos of a deleted Session')))
    }
  })
}
