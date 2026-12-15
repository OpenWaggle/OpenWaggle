/**
 * Settings > Memory's local counts (#622 decision 18): every write path that the counts name
 * records here, and the page reads the last 30 days. Recording never fails the change it counts:
 * a lost entry only makes a count low.
 */
import type { MemoryActivityCounts } from '@shared/types/memory-notes-page'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import {
  countMemoryActivity,
  type MemoryActivityKind,
  memoryActivityWindowStart,
} from '../../domain/memory/memory-activity'
import { createLogger } from '../../logger'
import { MemoryActivityLog, type MemoryActivityLogShape } from '../../ports/memory-activity-log'

const logger = createLogger('memory')

function logFailure(message: string) {
  return (error: Error) => Effect.sync(() => logger.warn(message, { error: error.message }))
}

/** Records one `kind` per note in `log`; never fails. */
export function recordMemoryActivityIn(
  log: MemoryActivityLogShape,
  kind: MemoryActivityKind,
  noteIds: readonly string[],
  at: number,
) {
  return Effect.forEach(noteIds, (noteId) => log.record({ kind, at, noteId }), {
    discard: true,
  }).pipe(Effect.catch(logFailure('A note change could not be counted')))
}

/** Records one `kind` per note in the runtime's log, when it has one; never fails. */
export function recordMemoryActivity(
  kind: MemoryActivityKind,
  noteIds: readonly string[],
  at: number = Date.now(),
) {
  return Effect.gen(function* () {
    const log = yield* Effect.serviceOption(MemoryActivityLog)
    if (Option.isNone(log) || noteIds.length === 0) return
    yield* recordMemoryActivityIn(log.value, kind, noteIds, at)
  })
}

/** Takes back the last `kind` of each note, as when the person undoes a delete; never fails. */
export function forgetMemoryActivity(kind: MemoryActivityKind, noteIds: readonly string[]) {
  return Effect.gen(function* () {
    const log = yield* Effect.serviceOption(MemoryActivityLog)
    if (Option.isNone(log) || noteIds.length === 0) return
    yield* log.value
      .forget(kind, noteIds)
      .pipe(Effect.catch(logFailure('A note change could not be taken back from the counts')))
  })
}

/**
 * The counts of the last 30 days, or `undefined` in a runtime without the record or when it cannot
 * be read, so a caller can tell "none" from "not known". Never fails.
 */
export function readMemoryActivityCounts(now: number = Date.now()) {
  return Effect.gen(function* () {
    const log = yield* Effect.serviceOption(MemoryActivityLog)
    if (Option.isNone(log)) return undefined
    return yield* log.value.since(memoryActivityWindowStart(now)).pipe(
      Effect.map((activities) => countMemoryActivity(activities, now)),
      Effect.catch((error) =>
        logFailure('The note change counts could not be read')(error).pipe(Effect.as(undefined)),
      ),
    )
  })
}

/** The counts of the last 30 days; zero for each when the record cannot be read. */
export function memoryActivityCounts(now: number = Date.now()) {
  return readMemoryActivityCounts(now).pipe(
    Effect.map((read) => {
      const counts: MemoryActivityCounts = read ?? countMemoryActivity([], now)
      return counts
    }),
  )
}
