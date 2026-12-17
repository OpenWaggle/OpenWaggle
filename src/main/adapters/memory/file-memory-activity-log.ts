/**
 * Settings > Memory's local counts (#622 decision 18) as one small JSON file in the Session Host's
 * state folder. Each entry holds a kind, a time and a note ID, and each write drops what is older
 * than the counts reach.
 */
import { Schema } from '@shared/schema'
import * as Effect from 'effect/Effect'
import {
  forgetMemoryActivity,
  MEMORY_ACTIVITY_KINDS,
  type MemoryActivity,
  pruneMemoryActivity,
} from '../../domain/memory/memory-activity'
import type { MemoryActivityLogShape } from '../../ports/memory-activity-log'
import { createJsonStateFile } from './json-state-file'

const FILE_VERSION = 1

const activityFileSchema = Schema.Struct({
  version: Schema.Literal(FILE_VERSION),
  activities: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(MEMORY_ACTIVITY_KINDS),
      at: Schema.Finite,
      noteId: Schema.String,
    }),
  ),
})

export function createFileMemoryActivityLog(file: string, now: () => number = Date.now) {
  const state = createJsonStateFile({
    file,
    schema: activityFileSchema,
    empty: { version: FILE_VERSION, activities: [] },
    // The counts then start again from zero; the notes themselves are untouched.
    unreadable: 'Ignored an unreadable record of note changes',
  })

  function change(update: (activities: readonly MemoryActivity[]) => readonly MemoryActivity[]) {
    return state.change((current) => ({
      version: FILE_VERSION,
      activities: pruneMemoryActivity(update(current.activities), now()),
    }))
  }

  const log: MemoryActivityLogShape = {
    record: (activity) => change((activities) => [...activities, activity]),
    forget: (kind, noteIds) =>
      change((activities) => forgetMemoryActivity(activities, kind, noteIds)),
    since: (since) =>
      state
        .read()
        .pipe(
          Effect.map(({ activities }) => activities.filter((activity) => activity.at >= since)),
        ),
  }
  return log
}
