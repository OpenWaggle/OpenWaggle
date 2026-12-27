/**
 * The Host's record of the Undos of note changes that stopped partway (#622 decision 20), read and
 * written for one change's row. A record that cannot be read or written only costs the row its
 * Undo again: it then reads changed, so every failure here is logged and carried on from.
 */
import * as Effect from 'effect/Effect'
import type { Note } from '../../domain/memory/note'
import { createLogger } from '../../logger'
import { memoryRefusalOf } from '../../ports/memory-provider'
import type { ReplacedNotesStoreShape } from '../../ports/replaced-notes-store'
import type { NoteChangeRowId, StoppedUndosStoreShape } from '../../ports/stopped-undos-store'

const logger = createLogger('memory')

/** The notes the row's Undo left when it stopped partway; none without a record. */
export function stoppedUndoOf(store: StoppedUndosStoreShape | undefined, row: NoteChangeRowId) {
  if (!store) return Effect.succeed<ReadonlySet<string>>(new Set())
  return store.remaining(row).pipe(
    Effect.map((noteIds) => new Set<string>(noteIds)),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('The stopped Undos could not be read', { error: error.message })
        return new Set<string>()
      }),
    ),
  )
}

/** Records the notes the row's Undo left when it stopped, and says whether the record was kept. */
export function recordStoppedUndo(
  store: StoppedUndosStoreShape | undefined,
  row: NoteChangeRowId,
  noteIds: readonly string[],
) {
  if (!store || noteIds.length === 0) return Effect.succeed(false)
  return store.record(row, noteIds).pipe(
    Effect.as(true),
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.warn('A stopped Undo could not be recorded', { error: error.message })
        return false
      }),
    ),
  )
}

/** Forgets the row's stopped Undo, if `stoppedUndo` says it had one: it finished, or moved on. */
export function forgetStoppedUndo(
  store: StoppedUndosStoreShape | undefined,
  row: NoteChangeRowId,
  stoppedUndo: ReadonlySet<string>,
) {
  if (!store || stoppedUndo.size === 0) return Effect.void
  return store
    .clear(row)
    .pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          logger.warn('A stopped Undo could not be forgotten', { error: error.message }),
        ),
      ),
    )
}

/** Takes notes an Undo writes back out of the record of notes that corrections replaced. */
export function forgetReplacedNotes(
  store: ReplacedNotesStoreShape | undefined,
  noteIds: readonly string[],
) {
  if (!store) return Effect.void
  return store.remove(noteIds).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.warn('A restored note could not leave the replaced notes', {
          error: error.message,
        }),
      ),
    ),
  )
}

/** What the writes did before they finished or stopped, and why they stopped. */
export interface AppliedWrites {
  readonly saved: Note[]
  readonly removed: Note['id'][]
  failure: Error | null
  /** A note the change should have removed is still there, for `failure`. */
  kept: boolean
}

/** Records that a note stayed for `failure`; the writes go on. */
export function keptAfter(applied: AppliedWrites, failure: Error | undefined) {
  if (failure === undefined) return
  applied.failure = failure
  applied.kept = true
}

/**
 * Why the writes stopped partway: the notes that came back, and how to finish when the Host kept
 * the record Undo again needs.
 */
export function partlyWrittenMessage(
  applied: AppliedWrites,
  action: 'undo' | 'restore',
  resumable: boolean,
) {
  const back = applied.saved.map((note) => `“${note.text}”`).join(', ')
  const verb = action === 'undo' ? 'Undo' : 'Restore'
  const came = back.length > 0 ? `: ${back} came back` : ''
  const rest = applied.kept
    ? 'a note it should have removed is still there'
    : 'the other notes could not be written'
  return [
    `${verb} stopped partway${came}, and ${rest}.`,
    memoryRefusalOf(applied.failure),
    resumable ? `${verb} again to finish.` : undefined,
  ]
    .filter((sentence) => sentence !== undefined)
    .join(' ')
}
