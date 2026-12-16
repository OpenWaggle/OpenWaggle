import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { testComb, testNote, YESTERDAY } from '../../../adapters/memory/__tests__/comb-test-support'
import type { MemoryActivity } from '../../../domain/memory/memory-activity'
import type { UsageStatisticsObservation } from '../../../domain/usage-statistics/usage-statistics-observations'
import { MemoryActivityLog, type MemoryActivityLogShape } from '../../../ports/memory-activity-log'
import { MemoryProvider, type MemoryProviderShape } from '../../../ports/memory-provider'
import { UsageStatisticsRecorder } from '../../../ports/usage-statistics-recorder'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import {
  memoryUsageStatisticsDailyGate,
  recordMemoryForUsageStatistics,
} from '../memory-usage-statistics'

const SETTINGS = { ...DEFAULT_SETTINGS, memoryInChats: true, memoryPersonalNotesInProjects: false }
const DAY_MS = 86_400_000

function activityLog(read: Effect.Effect<readonly MemoryActivity[], Error>) {
  const log: MemoryActivityLogShape = {
    record: () => Effect.void,
    forget: () => Effect.void,
    since: (since) =>
      read.pipe(Effect.map((activities) => activities.filter((activity) => activity.at >= since))),
  }
  return log
}

async function recorded(
  provider: MemoryProviderShape | null,
  enabled = true,
  log?: MemoryActivityLogShape,
  firstToday = memoryUsageStatisticsDailyGate(),
) {
  const observations: UsageStatisticsObservation[] = []
  const recorder = UsageStatisticsRecorder.of({
    record: () => Effect.void,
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
  const recording = recordMemoryForUsageStatistics(SETTINGS, firstToday).pipe(
    Effect.provideService(UsageStatisticsRecorder, recorder),
  )
  const effect = log ? recording.pipe(Effect.provideService(MemoryActivityLog, log)) : recording
  await Effect.runPromise(
    provider ? effect.pipe(Effect.provideService(MemoryProvider, provider)) : effect,
  )
  return observations
}

/** #622 decision 18: numbers and on/off states only, never what a note says. */
describe('Memory usage statistics', () => {
  it('reports the switches, the provider kind and every Personal note, expired ones too', async () => {
    const { provider, save } = await testComb()
    await save(testNote({ text: 'Answers in Spanish.' }))
    await save(testNote({ text: 'Uses metric units.', load: 'on-demand' }))
    await save(testNote({ text: 'Trip next week.', expiresAt: YESTERDAY }))

    const observations = await recorded(provider)

    expect(observations).toEqual([
      {
        kind: 'memory',
        state: {
          notesInChats: true,
          personalNotesInProjects: false,
          provider: 'comb',
          notes: 3,
        },
      },
    ])
    expect(JSON.stringify(observations)).not.toMatch(/Spanish|metric|Trip/u)
  })

  it("reports the last 30 days' saves and undone saves from the activity log", async () => {
    const { provider, save } = await testComb()
    await save(testNote({ text: 'Answers in Spanish.' }))
    const now = Date.now()
    const log = activityLog(
      Effect.succeed([
        { kind: 'saved', at: now - 40 * DAY_MS, noteId: 'old' },
        { kind: 'undone', at: now - 40 * DAY_MS, noteId: 'old' },
        { kind: 'saved', at: now - DAY_MS, noteId: 'a' },
        { kind: 'saved', at: now - DAY_MS, noteId: 'b' },
        { kind: 'saved', at: now, noteId: 'c' },
        { kind: 'undone', at: now, noteId: 'c' },
        { kind: 'deleted', at: now, noteId: 'a' },
      ]),
    )

    const observations = await recorded(provider, true, log)

    expect(observations).toEqual([
      {
        kind: 'memory',
        state: {
          notesInChats: true,
          personalNotesInProjects: false,
          provider: 'comb',
          notes: 1,
          saves: 3,
          savesUndone: 1,
        },
      },
    ])
  })

  it('sends no save counts when the activity log cannot be read', async () => {
    const { provider } = await testComb()

    const observations = await recorded(
      provider,
      true,
      activityLog(Effect.fail(new Error('The activity file is locked.'))),
    )

    expect(observations).toEqual([
      {
        kind: 'memory',
        state: { notesInChats: true, personalNotesInProjects: false, provider: 'comb', notes: 0 },
      },
    ])
  })

  it('sends no count when the store cannot be read', async () => {
    const root = await temporaryTestDirectory('memory-statistics-')
    const personalFolder = path.join(root, 'personal')
    await writeFile(personalFolder, 'not a folder')

    const observations = await recorded(createCombMemoryProvider({ personalFolder }))

    expect(observations).toEqual([
      {
        kind: 'memory',
        state: { notesInChats: true, personalNotesInProjects: false, provider: 'comb' },
      },
    ])
  })

  it('counts notes once a day, not on every Run', async () => {
    const { provider, save } = await testComb()
    await save(testNote({ text: 'Answers in Spanish.' }))
    const list = vi.spyOn(provider, 'list')
    let now = Date.UTC(2026, 11, 16, 9)
    const firstToday = memoryUsageStatisticsDailyGate(() => now)

    const first = await recorded(provider, true, undefined, firstToday)
    now += 6 * 60 * 60 * 1000
    const later = await recorded(provider, true, undefined, firstToday)
    now = Date.UTC(2026, 11, 17, 0, 1)
    const nextDay = await recorded(provider, true, undefined, firstToday)

    expect(first).toHaveLength(1)
    expect(later).toEqual([])
    expect(nextDay).toHaveLength(1)
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('does not use up the day while statistics are off', async () => {
    const { provider } = await testComb()
    const firstToday = memoryUsageStatisticsDailyGate(() => Date.UTC(2026, 11, 16, 9))

    expect(await recorded(provider, false, undefined, firstToday)).toEqual([])
    expect(await recorded(provider, true, undefined, firstToday)).toHaveLength(1)
  })

  it('records nothing without a Memory provider or while statistics are off', async () => {
    const { provider } = await testComb()

    expect(await recorded(null)).toEqual([])
    expect(await recorded(provider, false)).toEqual([])
  })
})
