/**
 * Undo and Restore of a `save_note` change, asked from its row in a Session's conversation (#622
 * decision 20). They run outside any Run, as the person's own action in that Session: the write is
 * recorded as the Session's own, so it never comes back to it as an update, while every other open
 * Session finds it in its next update as for any change elsewhere (decision 3). A change whose
 * notes changed since in another Session or in Settings is left as it is. Never fails: a provider
 * that cannot be read gives the `unavailable` state. Settings > Memory counts an Undo as a save
 * undone in the chat, and a Restore takes that back (decision 18), for the notes each wrote. An
 * Undo that stopped partway says which notes came back, and its row offers Undo again to finish.
 *
 * The window sends the change, notes included, so every note is checked as a note before it is
 * written (`restoredNote`). Undo writes back notes that were there before the change, whatever the
 * always-loaded limit says now, as Settings' Undo of a delete does; Restore writes a note again,
 * so it must fit the limit as a save would.
 */
import type { NoteChange, NoteChangeState, RevertNoteChangeResult } from '@shared/types/memory'
import * as Effect from 'effect/Effect'
import * as Result from 'effect/Result'
import { checkAlwaysLoadedSave } from '../../domain/memory/always-loaded-limit'
import type { Note, NoteScope } from '../../domain/memory/note'
import { alreadyRestored } from '../../domain/memory/restored-note'
import {
  type NoteChangeWrites,
  noteChangeState,
  noteChangeWrites,
  noteChangeWrittenIds,
} from '../../domain/memory/note-change-reversal'
import { notesInEffect } from '../../domain/memory/notes-in-effect'
import { createLogger } from '../../logger'
import type { MemoryProviderShape } from '../../ports/memory-provider'
import type { ReplacedNotesStoreShape } from '../../ports/replaced-notes-store'
import type { SeenNotesStoreShape } from '../../ports/seen-notes-store'
import { forgetMemoryActivity, recordMemoryActivity } from './memory-activity'
import { recordOwnNoteWrite } from './note-updates'

const logger = createLogger('memory')

export interface NoteChangeInput {
  readonly provider: MemoryProviderShape
  readonly scope: NoteScope
  readonly change: NoteChange
  /** The notes corrections replaced; without it a replaced note reads as undone. */
  readonly replacedNotes?: ReplacedNotesStoreShape
}

export interface RevertNoteChangeOperationInput extends NoteChangeInput {
  readonly sessionId: string
  readonly action: 'undo' | 'restore'
  /** The always-loaded limit of the scope, in tokens, which a Restore must fit. */
  readonly alwaysLoadedLimit: number
  /** What each Session was shown; without it the write is not recorded as the Session's own. */
  readonly seenNotes?: SeenNotesStoreShape
}

const CHANGED_MESSAGE =
  'These notes changed since, in another Session or in Settings, so they were left as they are.'
const UNAVAILABLE_MESSAGE = 'Memory is unavailable right now, so nothing changed.'
const NOT_RESTORABLE_MESSAGE = 'This note was saved before it could be restored from here.'
const NOT_WRITABLE_MESSAGE =
  'These notes cannot be written back as the conversation recorded them, so nothing changed.'

/** Why the row cannot write its notes: an older save kept no whole note, or a record is invalid. */
function unwritableMessage(change: NoteChange, action: 'undo' | 'restore') {
  const older = action === 'restore' && change.kind === 'saved' && change.note === undefined
  return older ? NOT_RESTORABLE_MESSAGE : NOT_WRITABLE_MESSAGE
}
const REPLACED_MESSAGE = 'A later correction replaced this note, so it was left as it is.'

function overLimitMessage(neededTokens: number, limitTokens: number) {
  return `Restoring this note would take always-loaded notes to about ${String(neededTokens)} tokens, over the limit of ${String(limitTokens)}. Unpin or shorten another note in Settings > Memory first.`
}

/**
 * Why a Restore cannot write its notes: the always-loaded ones must fit the limit with the notes it
 * takes away gone, as `save_note` checks. Undo is never refused here. Null when they fit.
 */
function restoreOverLimit(input: RevertNoteChangeOperationInput, writes: NoteChangeWrites) {
  return Effect.gen(function* () {
    const pinned = writes.save.filter((note) => note.load === 'always')
    if (input.action !== 'restore' || pinned.length === 0) return null
    const { notes } = yield* input.provider.list({ scope: input.scope, load: 'always' })
    let alwaysLoaded = notesInEffect(notes, Date.now())
    for (const note of pinned) {
      const check = checkAlwaysLoadedSave({
        alwaysLoaded,
        note,
        replaces: writes.remove,
        limitTokens: input.alwaysLoadedLimit,
      })
      if (!check.fits) return overLimitMessage(check.neededTokens, check.limitTokens)
      alwaysLoaded = [...alwaysLoaded.filter((kept) => kept.id !== note.id), note]
    }
    return null
  })
}

/** Which notes the change wrote a correction replaced since; none when that cannot be read. */
function replacedIdsOf(input: NoteChangeInput) {
  const { replacedNotes } = input
  if (!replacedNotes) return Effect.succeed<ReadonlySet<string>>(new Set())
  return replacedNotes.which(noteChangeWrittenIds(input.change)).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('The replaced notes could not be read', { error: error.message })
        return new Set<string>()
      }),
    ),
  )
}

function currentState(input: NoteChangeInput) {
  return Effect.gen(function* () {
    const { notes } = yield* input.provider.list({ scope: input.scope, expiry: 'all' })
    const held = new Map(notes.map((note) => [note.id, note]))
    const replacedIds = yield* replacedIdsOf(input)
    return { state: noteChangeState(input.change, held, replacedIds), held }
  })
}

/** Where the change stands now, for its row. */
export function readNoteChangeState(input: NoteChangeInput) {
  return currentState(input).pipe(
    Effect.map(({ state }) => state),
    Effect.catch(() => Effect.succeed<NoteChangeState>('unavailable')),
  )
}

function result(state: NoteChangeState, message?: string) {
  const outcome: RevertNoteChangeResult = { state, ...(message ? { message } : {}) }
  return outcome
}

/** What the writes did before they finished or stopped, and why they stopped. */
interface AppliedWrites {
  readonly saved: Note[]
  readonly removed: Note['id'][]
  failure: Error | null
}

/**
 * Saves the notes in order, the first removing what the change names, or only removes them. A note
 * the scope already holds as it is written, and a note to remove it no longer holds, are left out:
 * an Undo that stopped partway wrote them. A failure stops the writes; the result says what they
 * did before it.
 */
function applyWrites(
  input: RevertNoteChangeOperationInput,
  writes: NoteChangeWrites,
  held: ReadonlyMap<string, Note>,
) {
  return Effect.gen(function* () {
    const recordOwn = (saved: Note | undefined, removed: readonly Note['id'][]) =>
      input.seenNotes
        ? recordOwnNoteWrite(input.seenNotes, input.sessionId, input.scope, {
            ...(saved ? { saved } : {}),
            removed,
          })
        : Effect.void
    // A note saved again is back, so no longer one a correction replaced.
    const savedAgain = writes.save.map((note) => note.id)
    if (input.replacedNotes && savedAgain.length > 0) {
      yield* input.replacedNotes.remove(savedAgain).pipe(
        Effect.catch((error) =>
          Effect.sync(() =>
            logger.warn('A restored note could not leave the replaced notes', {
              error: error.message,
            }),
          ),
        ),
      )
    }
    const applied: AppliedWrites = { saved: [], removed: [], failure: null }
    let remove = writes.remove.filter((id) => held.has(id))
    const pending = writes.save.filter((note) => !alreadyRestored(held, note))
    if (pending.length === 0 && remove.length > 0) {
      const outcome = yield* Effect.result(
        input.provider.delete({ scope: input.scope, ids: remove }),
      )
      if (Result.isFailure(outcome)) applied.failure = outcome.failure
      else {
        applied.removed.push(...outcome.success.deleted)
        yield* recordOwn(undefined, outcome.success.deleted)
      }
    }
    for (const note of pending) {
      const outcome = yield* Effect.result(
        input.provider.save({
          scope: input.scope,
          note,
          ...(remove.length === 0 ? {} : { replaces: remove }),
        }),
      )
      if (Result.isFailure(outcome)) {
        applied.failure = outcome.failure
        break
      }
      remove = []
      applied.saved.push(outcome.success.note)
      applied.removed.push(...outcome.success.replaced)
      yield* recordOwn(outcome.success.note, outcome.success.replaced)
    }
    return applied
  })
}

/** Why the writes stopped partway: the notes that came back, and how to finish. */
function partlyWrittenMessage(applied: AppliedWrites, action: 'undo' | 'restore') {
  const back = applied.saved.map((note) => `“${note.text}”`).join(', ')
  const verb = action === 'undo' ? 'Undo' : 'Restore'
  return back.length > 0
    ? `${verb} stopped partway: ${back} came back, and the other notes could not be written. ${verb} again to finish.`
    : `${verb} stopped partway, and the other notes could not be written. ${verb} again to finish.`
}

/** The notes an Undo counts as undone in the chat: the saved one, or the removed ones. */
function activityIdsOf(change: NoteChange) {
  return change.kind === 'saved' ? [change.noteId] : change.notes.map((note) => note.id)
}

/**
 * Undoes an applied change or restores an undone one. The state is read again first, so a row
 * that is behind (the notes changed in another Session or in Settings) changes nothing.
 */
export function revertNoteChange(input: RevertNoteChangeOperationInput) {
  return Effect.gen(function* () {
    const expected: NoteChangeState = input.action === 'undo' ? 'applied' : 'undone'
    const target: NoteChangeState = input.action === 'undo' ? 'undone' : 'applied'
    const { state, held } = yield* currentState(input)
    // Already done, from another window or a second press: nothing to write.
    if (state === target) return result(state)
    if (state === 'replaced') return result(state, REPLACED_MESSAGE)
    if (state !== expected) return result(state, CHANGED_MESSAGE)
    const writes = noteChangeWrites(input.change, input.action)
    if (!writes) return result(state, unwritableMessage(input.change, input.action))
    const overLimit = yield* restoreOverLimit(input, writes)
    if (overLimit !== null) return result(state, overLimit)
    const applied = yield* applyWrites(input, writes, held)
    // Only what this call wrote counts: an earlier Undo that stopped partway counted its own notes.
    const touched = new Set<string>([...applied.saved.map((note) => note.id), ...applied.removed])
    const counted = activityIdsOf(input.change).filter((id) => touched.has(id))
    yield* input.action === 'undo'
      ? recordMemoryActivity('undone', counted)
      : forgetMemoryActivity('undone', counted)
    if (applied.failure === null) return result(target)
    if (touched.size === 0) return yield* Effect.fail(applied.failure)
    logger.warn('A note change stopped partway', {
      sessionId: input.sessionId,
      error: applied.failure.message,
    })
    return result(yield* readNoteChangeState(input), partlyWrittenMessage(applied, input.action))
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn(
          `A note change could not be ${input.action === 'undo' ? 'undone' : 'restored'}`,
          {
            sessionId: input.sessionId,
            error: error.message,
          },
        )
        return result('unavailable', UNAVAILABLE_MESSAGE)
      }),
    ),
  )
}
