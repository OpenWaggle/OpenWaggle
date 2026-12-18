import * as Effect from 'effect/Effect'
import type { UsageStatisticsRecorderShape } from '../ports/usage-statistics-recorder'
import { isUsageStatisticsEnabled } from '../usage-statistics/usage-statistics-enablement'
import { recordUsageStatistics } from '../usage-statistics/usage-statistics-recorder'

/** `recordWhenEnabled` of this process's recorder: `observe` runs only while statistics are on. */
export const recordUsageStatisticsWhenEnabled: UsageStatisticsRecorderShape['recordWhenEnabled'] = (
  observe,
) =>
  Effect.suspend(() => (isUsageStatisticsEnabled() ? observe : Effect.succeed(undefined))).pipe(
    Effect.flatMap((observation) =>
      observation ? Effect.sync(() => recordUsageStatistics(observation)) : Effect.void,
    ),
    Effect.catchCause(() => Effect.void),
  )
