/**
 * The notes a correction replaced (#622), as one small JSON file of note IDs in the Session Host's
 * state folder. The newest are kept when it passes its cap; an older row past it reads as undone.
 */
import { Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import type { ReplacedNotesStoreShape } from '../../ports/replaced-notes-store'
import { createJsonStateFile } from './json-state-file'

const FILE_VERSION = 1
/** Far more corrections than a person makes; at 30 bytes an ID the file stays small. */
export const REPLACED_NOTES_CAP = 10_000

const replacedNotesFileSchema = Schema.Struct({
  version: Schema.Literal(FILE_VERSION),
  /** Oldest first. */
  noteIds: Schema.Array(Schema.String),
})

export function createFileReplacedNotesStore(file: string, cap: number = REPLACED_NOTES_CAP) {
  const state = createJsonStateFile({
    file,
    schema: replacedNotesFileSchema,
    empty: { version: FILE_VERSION, noteIds: [] },
    unreadable: 'Ignored an unreadable record of replaced notes',
  })

  function change(update: (noteIds: readonly string[]) => readonly string[]) {
    return state.change((current) => ({
      version: FILE_VERSION,
      noteIds: update(current.noteIds).slice(-cap),
    }))
  }

  const store: ReplacedNotesStoreShape = {
    add: (noteIds) =>
      noteIds.length === 0
        ? Effect.void
        : change((current) => {
            const added = new Set(noteIds)
            return [...current.filter((id) => !added.has(id)), ...added]
          }),
    remove: (noteIds) => {
      if (noteIds.length === 0) return Effect.void
      const removed = new Set(noteIds)
      return change((current) => current.filter((id) => !removed.has(id)))
    },
    which: (noteIds) =>
      state.read().pipe(
        Effect.map((current) => {
          const replaced = new Set(current.noteIds)
          return new Set(noteIds.filter((id) => replaced.has(id)))
        }),
      ),
  }
  return store
}
