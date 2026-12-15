import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsageStatisticsObservation } from '../../domain/usage-statistics/usage-statistics-observations'

const harness = vi.hoisted(() => {
  const observations: UsageStatisticsObservation[] = []
  return { enabled: true, observations }
})

vi.mock('../../usage-statistics/usage-statistics-enablement', () => ({
  isUsageStatisticsEnabled: () => harness.enabled,
}))
vi.mock('../../usage-statistics/usage-statistics-recorder', () => ({
  recordUsageStatistics: (observation: UsageStatisticsObservation) =>
    harness.observations.push(observation),
}))

import { recordUsageStatisticsWhenEnabled } from '../usage-statistics-record-when-enabled'

const TERMINAL: UsageStatisticsObservation = { kind: 'feature', flag: 'terminal' }

describe('recordUsageStatisticsWhenEnabled', () => {
  beforeEach(() => {
    harness.enabled = true
    harness.observations.length = 0
  })

  it('reads and records while statistics are on', async () => {
    await Effect.runPromise(recordUsageStatisticsWhenEnabled(Effect.succeed(TERMINAL)))
    expect(harness.observations).toEqual([TERMINAL])
  })

  it('never reads while statistics are off', async () => {
    harness.enabled = false
    let reads = 0
    await Effect.runPromise(
      recordUsageStatisticsWhenEnabled(
        Effect.sync(() => {
          reads += 1
          return TERMINAL
        }),
      ),
    )
    expect(reads).toBe(0)
    expect(harness.observations).toEqual([])
  })

  it('records nothing for an empty reading and never fails', async () => {
    await Effect.runPromise(recordUsageStatisticsWhenEnabled(Effect.succeed(undefined)))
    await expect(
      Effect.runPromise(recordUsageStatisticsWhenEnabled(Effect.die(new Error('read broke')))),
    ).resolves.toBeUndefined()
    expect(harness.observations).toEqual([])
  })
})
