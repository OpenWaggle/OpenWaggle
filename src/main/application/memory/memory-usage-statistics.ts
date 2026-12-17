/**
 * Memory's anonymous usage statistics (#622 decision 18): whether notes are on in Chats and in
 * projects, how many Personal notes exist, how many notes were saved and undone in the last 30
 * days (the counts Settings > Memory shows, from the activity log), and which kind of provider
 * keeps them. Only numbers and on/off states leave this module; never note text, titles or search
 * words. Counting reads the store and the log, so it runs only while statistics are on, at most
 * once a day per process, and a store or log that cannot be read sends no count.
 */
import type { Settings } from '@shared/types/settings'
import { usageStatisticsDay } from '@shared/usage-statistics/validation'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import { PERSONAL_NOTES } from '../../domain/memory/note'
import type { UsageStatisticsObservation } from '../../domain/usage-statistics/usage-statistics-observations'
import { MemoryProvider } from '../../ports/memory-provider'
import { recordUsageStatisticsObservationWhenEnabled } from '../usage-statistics-recording'
import { readMemoryActivityCounts } from './memory-activity'

/**
 * Says yes the first time it is asked on each day (UTC, as Usage statistics count days), and no
 * after that until the day changes.
 */
export function memoryUsageStatisticsDailyGate(now: () => number = Date.now) {
  let claimedDay: string | null = null
  return () => {
    const day = usageStatisticsDay(now())
    if (claimedDay === day) return false
    claimedDay = day
    return true
  }
}

/** Every Run asks; the Session Host counts notes for the first one of each day. */
const processDailyGate = memoryUsageStatisticsDailyGate()

/**
 * Notes Memory as the day's first Run found it, for today's `install.active`. Listing every note
 * and reading the activity log on every Run cost a store read per Run for one number a day, so a
 * later Run the same day records nothing. Nothing in a runtime without a Memory provider. Never
 * fails.
 */
export function recordMemoryForUsageStatistics(
  settings: Pick<Settings, 'memoryInChats' | 'memoryPersonalNotesInProjects'>,
  firstToday: () => boolean = processDailyGate,
) {
  return recordUsageStatisticsObservationWhenEnabled(
    Effect.gen(function* () {
      // Claimed before the first read, so Runs that start together count once.
      if (!firstToday()) return undefined
      const provider = yield* Effect.serviceOption(MemoryProvider)
      if (Option.isNone(provider)) return undefined
      const notes = yield* provider.value.list({ scope: PERSONAL_NOTES, expiry: 'all' }).pipe(
        Effect.map((listed) => listed.notes.length),
        Effect.orElseSucceed(() => undefined),
      )
      const activity = yield* readMemoryActivityCounts()
      const observation: UsageStatisticsObservation = {
        kind: 'memory',
        state: {
          notesInChats: settings.memoryInChats,
          personalNotesInProjects: settings.memoryPersonalNotesInProjects,
          provider: provider.value.kind,
          ...(notes === undefined ? {} : { notes }),
          ...(activity === undefined
            ? {}
            : { saves: activity.saved, savesUndone: activity.undone }),
        },
      }
      return observation
    }),
  )
}
