/**
 * The Undos of note changes that stopped partway (#622), as one small JSON file in the Session
 * Host's state folder: each row's Session and tool call with the note IDs still to write back,
 * never their text. The newest are kept when it passes its cap; a row past it reads as changed.
 */
import { Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import type { NoteChangeRowId, StoppedUndosStoreShape } from '../../ports/stopped-undos-store'
import { createJsonStateFile } from './json-state-file'

const FILE_VERSION = 1
/** An Undo stops partway only when the notes store fails mid-write, so this is never reached. */
export const STOPPED_UNDOS_CAP = 500

const stoppedUndoSchema = Schema.Struct({
  sessionId: Schema.String,
  toolCallId: Schema.String,
  noteIds: Schema.Array(Schema.String),
})

const stoppedUndosFileSchema = Schema.Struct({
  version: Schema.Literal(FILE_VERSION),
  /** Oldest first. */
  undos: Schema.Array(stoppedUndoSchema),
})

type StoppedUndo = typeof stoppedUndoSchema.Type

function isRow(undo: StoppedUndo, row: NoteChangeRowId) {
  return undo.sessionId === row.sessionId && undo.toolCallId === row.toolCallId
}

export function createFileStoppedUndosStore(file: string, cap: number = STOPPED_UNDOS_CAP) {
  const state = createJsonStateFile({
    file,
    schema: stoppedUndosFileSchema,
    empty: { version: FILE_VERSION, undos: [] },
    unreadable: 'Ignored an unreadable record of stopped Undos',
  })

  function change(update: (undos: readonly StoppedUndo[]) => readonly StoppedUndo[]) {
    return state.change((current) => ({
      version: FILE_VERSION,
      undos: update(current.undos).slice(-cap),
    }))
  }

  const store: StoppedUndosStoreShape = {
    remaining: (row) =>
      state
        .read()
        .pipe(Effect.map((current) => current.undos.find((undo) => isRow(undo, row))?.noteIds)),
    record: (row, noteIds) =>
      change((undos) => [
        ...undos.filter((undo) => !isRow(undo, row)),
        { sessionId: row.sessionId, toolCallId: row.toolCallId, noteIds: [...noteIds] },
      ]),
    clear: (row) => change((undos) => undos.filter((undo) => !isRow(undo, row))),
    forgetSession: (sessionId) =>
      change((undos) => undos.filter((undo) => undo.sessionId !== sessionId)),
  }
  return store
}
