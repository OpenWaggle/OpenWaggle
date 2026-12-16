/**
 * Undo and Restore of a `save_note` change, asked from its row in a Session's conversation (#622
 * decision 20). They run outside any Run, as the person's own action in that Session: the write is
 * recorded as the Session's own, so it never comes back to it as an update, while every other open
 * Session finds it in its next update as for any change elsewhere (decision 3). A change whose
 * notes changed since in another Session or in Settings is left as it is. Never fails: a provider
 * that cannot be read gives the `unavailable` state. Settings > Memory counts an Undo as a save
 * undone in the chat, and a Restore takes that back (decision 18), for the notes each wrote. An
 * Undo that stopped partway says which notes came back, and the Host records the ones it left
 * (`StoppedUndosStore`), so the row offers Undo again, which writes only those, while nothing else
 * changed them. The notes alone never mean an Undo stopped: without the record the row reads
 * changed.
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
import {
  type NoteChangeWrites,
  noteChangeState,
  partlyUndone,
  noteChangeWrites,
  noteChangeWrittenIds,
} from '../../domain/memory/note-change-reversal'
import { notesInEffect } from '../../domain/memory/notes-in-effect'
import { createLogger } from '../../logger'
import type { MemoryProviderShape } from '../../ports/memory-provider'
import type { ReplacedNotesStoreShape } from '../../ports/replaced-notes-store'
import type { SeenNotesStoreShape } from '../../ports/seen-notes-store'
import type { StoppedUndosStoreShape } from '../../ports/stopped-undos-store'
import { forgetMemoryActivity, recordMemoryActivity } from './memory-activity'
import { recordOwnNoteWrite } from './note-updates'
import { forgetStoppedUndo, recordStoppedUndo, stoppedUndoOf } from './stopped-undos'

const logger = createLogger('memory')

export interface NoteChangeInput {
  readonly provider: MemoryProviderShape
  readonly scope: NoteScope
  readonly change: NoteChange
  /** The Session whose conversation holds the change's row. */
  readonly sessionId: string
  /** The row's `save_note` tool call, which names the change for `stoppedUndos`. */
  readonly toolCallId: string
  /** The notes corrections replaced; without it a replaced note reads as undone. */
  readonly replacedNotes?: ReplacedNotesStoreShape
  /** The Undos that stopped partway; without it such an Undo reads as changed. */
  readonly stoppedUndos?: StoppedUndosStoreShape
}

export interface RevertNoteChangeOperationInput extends NoteChangeInput {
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
const UNDO_STOPPED_MESSAGE = 'The Undo of these notes stopped partway. Undo again to finish.'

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

function rowOf(input: NoteChangeInput) {
  return { sessionId: input.sessionId, toolCallId: input.toolCallId }
}

function currentState(input: NoteChangeInput) {
  return Effect.gen(function* () {
    const { notes } = yield* input.provider.list({ scope: input.scope, expiry: 'all' })
    const held = new Map(notes.map((note) => [note.id, note]))
    const replacedIds = yield* replacedIdsOf(input)
    const recorded = yield* stoppedUndoOf(input.stoppedUndos, rowOf(input))
    const state = noteChangeState(input.change, held, replacedIds, recorded)
    // The notes moved on since the Undo stopped, so its record can never be resumed.
    if (state !== 'changed' && state !== 'replaced') return { state, held, stoppedUndo: recorded }
    yield* forgetStoppedUndo(input.stoppedUndos, rowOf(input), recorded)
    return { state, held, stoppedUndo: new Set<string>() }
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
 * to remove the scope no longer holds is left out: an Undo that stopped partway removed it. A
 * failure stops the writes; the result says what they did before it.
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
    if (writes.save.length === 0 && remove.length > 0) {
      const outcome = yield* Effect.result(
        input.provider.delete({ scope: input.scope, ids: remove }),
      )
      if (Result.isFailure(outcome)) applied.failure = outcome.failure
      else {
        applied.removed.push(...outcome.success.deleted)
        yield* recordOwn(undefined, outcome.success.deleted)
      }
    }
    for (const note of writes.save) {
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

/**
 * Why the writes stopped partway: the notes that came back, and how to finish when the Host kept
 * the record Undo again needs.
 */
function partlyWrittenMessage(
  applied: AppliedWrites,
  action: 'undo' | 'restore',
  resumable: boolean,
) {
  const back = applied.saved.map((note) => `“${note.text}”`).join(', ')
  const verb = action === 'undo' ? 'Undo' : 'Restore'
  const stopped =
    back.length > 0
      ? `${verb} stopped partway: ${back} came back, and the other notes could not be written.`
      : `${verb} stopped partway, and the other notes could not be written.`
  return resumable ? `${stopped} ${verb} again to finish.` : stopped
}

/** The notes an Undo counts as undone in the chat: the saved one, or the removed ones. */
function activityIdsOf(change: NoteChange) {
  return change.kind === 'saved' ? [change.noteId] : change.notes.map((note) => note.id)
}

/** Already done. A Restore while an Undo is left to finish (stale window, double press) keeps it. */
function alreadyDone(
  input: RevertNoteChangeOperationInput,
  state: NoteChangeState,
  held: ReadonlyMap<string, Note>,
  stoppedUndo: ReadonlySet<string>,
) {
  if (input.action === 'restore' && partlyUndone(input.change, held, stoppedUndo)) {
    return Effect.succeed(result(state, UNDO_STOPPED_MESSAGE))
  }
  const row = rowOf(input)
  return forgetStoppedUndo(input.stoppedUndos, row, stoppedUndo).pipe(Effect.as(result(state)))
}

/**
 * Undoes an applied change or restores an undone one. The state is read again first, so a row
 * that is behind (the notes changed in another Session or in Settings) changes nothing.
 */
export function revertNoteChange(input: RevertNoteChangeOperationInput) {
  return Effect.gen(function* () {
    const expected: NoteChangeState = input.action === 'undo' ? 'applied' : 'undone'
    const target: NoteChangeState = input.action === 'undo' ? 'undone' : 'applied'
    const { state, held, stoppedUndo } = yield* currentState(input)
    // Already done, from another window or a second press: nothing to write.
    if (state === target) return yield* alreadyDone(input, state, held, stoppedUndo)
    if (state === 'replaced') return result(state, REPLACED_MESSAGE)
    if (state !== expected) return result(state, CHANGED_MESSAGE)
    // Undo again after one that stopped partway writes back only the notes it left.
    const resuming = input.action === 'undo' && partlyUndone(input.change, held, stoppedUndo)
    const writes = noteChangeWrites(input.change, input.action, resuming ? stoppedUndo : undefined)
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
    if (applied.failure === null) {
      yield* forgetStoppedUndo(input.stoppedUndos, rowOf(input), stoppedUndo)
      return result(target)
    }
    if (touched.size === 0) return yield* Effect.fail(applied.failure)
    logger.warn('A note change stopped partway', {
      sessionId: input.sessionId,
      error: applied.failure.message,
    })
    const savedIds = new Set(applied.saved.map((note) => note.id))
    const left = writes.save.filter((note) => !savedIds.has(note.id)).map((note) => note.id)
    const resumable =
      input.action === 'undo' && (yield* recordStoppedUndo(input.stoppedUndos, rowOf(input), left))
    const message = partlyWrittenMessage(applied, input.action, resumable)
    return result(yield* readNoteChangeState(input), message)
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
