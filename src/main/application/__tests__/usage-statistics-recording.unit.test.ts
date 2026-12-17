import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import type { UsageStatisticsObservation } from '../../domain/usage-statistics/usage-statistics-observations'
import { UsageStatisticsRecorder } from '../../ports/usage-statistics-recorder'
import {
  recordUsageStatisticsObservation,
  recordUsageStatisticsObservationWhenEnabled,
} from '../usage-statistics-recording'

function recorderRecordingInto(observations: UsageStatisticsObservation[], enabled = true) {
  return UsageStatisticsRecorder.of({
    record: (observation) => Effect.sync(() => void observations.push(observation)),
    recordWhenEnabled: (observe) =>
      enabled
        ? observe.pipe(
            Effect.flatMap((observation) =>
              Effect.sync(() => observation && observations.push(observation)),
            ),
          )
        : Effect.void,
    runStarted: () => Effect.void,
    runFinished: () => Effect.void,
  })
}

describe('Usage statistics recording through the port', () => {
  it('records an observation with the runtime’s recorder', async () => {
    const observations: UsageStatisticsObservation[] = []

    await Effect.runPromise(
      recordUsageStatisticsObservation({ kind: 'feature', flag: 'terminal' }).pipe(
        Effect.provideService(UsageStatisticsRecorder, recorderRecordingInto(observations)),
      ),
    )

    expect(observations).toEqual([{ kind: 'feature', flag: 'terminal' }])
  })

  it('does nothing in a runtime without a recorder and never fails its caller', async () => {
    await expect(
      Effect.runPromise(recordUsageStatisticsObservation({ kind: 'app-opened' })),
    ).resolves.toBeUndefined()

    const broken = UsageStatisticsRecorder.of({
      record: () => Effect.die(new Error('recorder broke')),
      recordWhenEnabled: () => Effect.die(new Error('recorder broke')),
      runStarted: () => Effect.void,
      runFinished: () => Effect.void,
    })
    await expect(
      Effect.runPromise(
        recordUsageStatisticsObservation({ kind: 'app-opened' }).pipe(
          Effect.provideService(UsageStatisticsRecorder, broken),
        ),
      ),
    ).resolves.toBeUndefined()
    await expect(
      Effect.runPromise(
        recordUsageStatisticsObservationWhenEnabled(Effect.succeed(undefined)).pipe(
          Effect.provideService(UsageStatisticsRecorder, broken),
        ),
      ),
    ).resolves.toBeUndefined()
  })

  it('reads a costly value only while the recorder records', async () => {
    const observations: UsageStatisticsObservation[] = []
    let reads = 0
    const observe = Effect.sync(() => {
      reads += 1
      return { kind: 'feature', flag: 'terminal' } satisfies UsageStatisticsObservation
    })

    await Effect.runPromise(
      recordUsageStatisticsObservationWhenEnabled(observe).pipe(
        Effect.provideService(UsageStatisticsRecorder, recorderRecordingInto(observations, false)),
      ),
    )
    expect(reads).toBe(0)

    await Effect.runPromise(
      recordUsageStatisticsObservationWhenEnabled(observe).pipe(
        Effect.provideService(UsageStatisticsRecorder, recorderRecordingInto(observations)),
      ),
    )
    expect(reads).toBe(1)
    expect(observations).toEqual([{ kind: 'feature', flag: 'terminal' }])
  })
})
