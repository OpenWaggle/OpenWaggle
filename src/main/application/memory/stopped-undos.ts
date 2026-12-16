/**
 * The Host's record of the Undos of note changes that stopped partway (#622 decision 20), read and
 * written for one change's row. A record that cannot be read or written only costs the row its
 * Undo again: it then reads changed, so every failure here is logged and carried on from.
 */
import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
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
