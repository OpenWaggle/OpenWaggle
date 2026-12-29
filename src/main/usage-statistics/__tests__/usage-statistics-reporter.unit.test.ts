import {
  USAGE_STATISTICS_FEATURE_FLAGS,
  USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS,
  USAGE_STATISTICS_VISUALIZATION_ERROR_CATEGORIES,
  USAGE_STATISTICS_VISUALIZATION_ERROR_TYPES,
  USAGE_STATISTICS_VISUALIZATION_FAILURE_KINDS,
  USAGE_STATISTICS_VISUALIZATION_LIBRARIES,
  USAGE_STATISTICS_VISUALIZATION_PACKAGES,
  USAGE_STATISTICS_VISUALIZATION_PHASES,
} from '@shared/usage-statistics/contract'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { describe, expect, it, vi } from 'vitest'
import {
  EMPTY_USAGE_STATISTICS_DAY,
  type UsageStatisticsDay,
} from '../../domain/usage-statistics/usage-statistics-observations'
import {
  runUsageStatisticsReporter,
  USAGE_STATISTICS_INITIAL_RETRY_DELAY_MS,
  USAGE_STATISTICS_REPORT_INTERVAL_MS,
} from '../usage-statistics-reporter'
import {
  ACTIVE,
  day,
  expectValidRequests,
  harness,
  hostState,
  names,
  OPENED,
  REPORTED,
  report,
} from './usage-statistics-reporter.test-harness'

vi.mock('../../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

describe('Usage statistics reporter', () => {
  it('sends each completed day once as a valid batch and never sends today', async () => {
    const { file, requests, dependencies } = harness({
      state: hostState({
        days: {
          '2026-10-01': ACTIVE,
          '2026-10-02': day([{ kind: 'run-compacted', mechanism: 'fallback' }]),
          '2026-10-03': OPENED,
        },
      }),
    })

    expect(await report(dependencies)).toEqual({ status: 'done', sentDays: 2 })
    expect(await report(dependencies)).toEqual({ status: 'done', sentDays: 0 })

    expect(names(requests)).toEqual([
      ['install.new@2026-10-01', 'install.onboarding@2026-10-01', 'install.active@2026-10-01'],
      ['run.compacted@2026-10-02'],
    ])
    expectValidRequests(requests)
    expect(Object.keys(file.persisted().days)).toEqual(['2026-10-03'])
    expect(file.persisted().reporting.closedDays).toEqual(['2026-10-01', '2026-10-02'])
    expect(file.persisted().install).toMatchObject({ ...REPORTED, lastActiveDay: '2026-10-01' })
  })

  it('sends the onboarding answer the GUI saved with install.onboarding and nowhere else', async () => {
    const { requests, dependencies } = harness({
      state: hostState({ days: { '2026-10-01': ACTIVE, '2026-10-02': ACTIVE } }),
      heardFrom: 'friend',
    })

    await report(dependencies)

    expectValidRequests(requests)
    const carrying = requests
      .flatMap((request) => request.events)
      .filter((event) => 'heard_from' in event.properties)
    expect(carrying).toEqual([
      expect.objectContaining({
        name: 'install.onboarding',
        day: '2026-10-01',
        properties: expect.objectContaining({ heard_from: 'friend' }),
      }),
    ])
  })

  it('ignores observations recorded for days after today', async () => {
    const { file, requests, dependencies } = harness({
      state: hostState({ install: REPORTED, days: { '2026-10-09': ACTIVE } }),
      guiDays: { '2026-10-08': OPENED },
    })

    await report(dependencies)

    expect(requests).toEqual([])
    expect(file.persisted().days).toEqual({})
  })

  // Decision Q46: Browse counts as a daily feature flag, recorded by the Session Host. Like every
  // flag it goes out with install.active, so only on a day with a Run.
  it('sends extensions_browsed with install.active on a day Browse was shown', async () => {
    const { requests, dependencies } = harness({
      state: hostState({
        install: REPORTED,
        days: {
          '2026-10-02': day([
            { kind: 'run-started', entryPoint: 'app' },
            { kind: 'feature', flag: 'extensions_browsed' },
          ]),
        },
      }),
    })

    await report(dependencies)

    expectValidRequests(requests)
    expect(requests[0]?.events).toContainEqual(
      expect.objectContaining({
        name: 'install.active',
        properties: expect.objectContaining({ extensions_browsed: true }),
      }),
    )
  })

  it('merges GUI observations into the same day without counting them twice', async () => {
    const { requests, dependencies } = harness({
      state: hostState({
        install: REPORTED,
        days: { '2026-10-02': day([{ kind: 'run-started', entryPoint: 'cli' }]) },
      }),
      guiDays: { '2026-10-02': day([{ kind: 'app-opened' }, { kind: 'feature', flag: 'voice' }]) },
    })

    await report(dependencies)
    // The GUI file still holds the day; the day is closed, so it is not sent again.
    await report(dependencies)

    expectValidRequests(requests)
    expect(requests.map((request) => request.events)).toEqual([
      [
        expect.objectContaining({
          name: 'install.active',
          properties: expect.objectContaining({ entry_points: ['cli'], voice: true }),
        }),
        { name: 'app.opened', day: '2026-10-02', properties: {} },
      ],
    ])
  })

  it('drops days the endpoint would reject as too old without sending them', async () => {
    const { file, requests, dependencies } = harness({
      state: hostState({
        install: { firstSeenDay: '2026-08-01', newReported: true },
        days: { '2026-08-01': OPENED },
      }),
    })

    await report(dependencies)

    expect(requests).toEqual([])
    expect(file.persisted().days).toEqual({})
    expect(file.persisted().install.onboardingReported).toBe(true)
  })

  it('sends nothing while statistics are off or the platform cannot be described', async () => {
    const off = harness({ state: hostState({ days: { '2026-10-01': OPENED } }) })
    const unsupported = harness({ state: hostState({ days: { '2026-10-01': OPENED } }) })

    expect(await report({ ...off.dependencies, isEnabled: () => false })).toEqual({
      status: 'disabled',
    })
    expect(
      await report({ ...unsupported.dependencies, context: () => Effect.succeed(undefined) }),
    ).toEqual({ status: 'unsupported' })
    expect([...off.requests, ...unsupported.requests]).toEqual([])
  })

  it('reports at startup, backs off after failures and returns to the hourly schedule', async () => {
    const delays: number[] = []
    const { dependencies } = harness({
      state: hostState({ install: REPORTED, days: { '2026-10-01': OPENED } }),
      deliveries: [
        { outcome: 'retry', reason: 'not-connected' },
        { outcome: 'retry', reason: 'endpoint-unavailable', status: 502 },
      ],
    })

    const exit = await Effect.runPromiseExit(
      runUsageStatisticsReporter({
        ...dependencies,
        sleep: (milliseconds) => {
          delays.push(milliseconds)
          return delays.length >= 4 ? Effect.interrupt : Effect.void
        },
      }),
    )

    expect(Exit.hasInterrupts(exit)).toBe(true)
    expect(delays).toEqual([
      USAGE_STATISTICS_INITIAL_RETRY_DELAY_MS,
      USAGE_STATISTICS_INITIAL_RETRY_DELAY_MS * 2,
      USAGE_STATISTICS_REPORT_INTERVAL_MS,
      USAGE_STATISTICS_REPORT_INTERVAL_MS,
    ])
  })

  it('drops an update.installed whose version an older build recorded off the contract', async () => {
    // Written before the version shape was tightened; recording would refuse it now.
    const recordedByOlderBuild: UsageStatisticsDay = {
      ...EMPTY_USAGE_STATISTICS_DAY,
      appOpened: 1,
      updates: ['1.0.0-beta.3', '0.0.0-test'],
    }
    const { requests, dependencies } = harness({
      state: hostState({ install: REPORTED, days: { '2026-10-02': recordedByOlderBuild } }),
    })

    expect(await report(dependencies)).toEqual({ status: 'done', sentDays: 1 })

    expect(requests.map((request) => request.events)).toEqual([
      [
        { name: 'app.opened', day: '2026-10-02', properties: {} },
        {
          name: 'update.installed',
          day: '2026-10-02',
          properties: { previous_version: '1.0.0-beta.3' },
        },
      ],
    ])
    expectValidRequests(requests)
  })

  it('sends visualization.shown and drops the latest ones first when a day would not fit a request', async () => {
    const LONG_PROVIDER = `provider-${'p'.repeat(119)}`
    const LONG_MODEL = `model-${'m'.repeat(122)}`
    const LONG_VERSION = `1.0.0-${'v'.repeat(58)}`
    const RUN = {
      entry_point: 'app',
      provider: LONG_PROVIDER,
      model: LONG_MODEL,
      thinking_level: 'minimal',
      access_mode: 'ask-for-approval',
      waggle: false,
      result: 'failed',
      failure_code: 'provider-unavailable',
      duration_s: 604_800,
      input_tokens: 1_000_000_000_000,
      output_tokens: 1_000_000_000_000,
    } as const
    const LONGEST_PACKAGES = [...USAGE_STATISTICS_VISUALIZATION_PACKAGES]
      .sort((a, b) => b.length - a.length)
      .slice(0, 32)
    const VISUALIZATION = {
      outcome: 'errors',
      failure_kinds: [...USAGE_STATISTICS_VISUALIZATION_FAILURE_KINDS],
      phases: [...USAGE_STATISTICS_VISUALIZATION_PHASES],
      error_types: [...USAGE_STATISTICS_VISUALIZATION_ERROR_TYPES],
      error_categories: [...USAGE_STATISTICS_VISUALIZATION_ERROR_CATEGORIES],
      libraries: [...USAGE_STATISTICS_VISUALIZATION_LIBRARIES],
      cdn_hosts: [...USAGE_STATISTICS_VISUALIZATION_CDN_HOSTS],
      packages: LONGEST_PACKAGES,
      provider: LONG_PROVIDER,
      model: LONG_MODEL,
      skill_version: '1',
    } as const
    const observed: UsageStatisticsDay = {
      ...EMPTY_USAGE_STATISTICS_DAY,
      ranRun: true,
      entryPoints: ['app'],
      features: [...USAGE_STATISTICS_FEATURE_FLAGS],
      mcpServers: Array.from(
        { length: 32 },
        (_, index) => `mcp-${String(index).padStart(2, '0')}-${'s'.repeat(121)}`,
      ),
      skills: Array.from(
        { length: 32 },
        (_, index) => `skill-${String(index).padStart(2, '0')}-${'k'.repeat(119)}`,
      ),
      appOpened: 20,
      updates: Array.from({ length: 5 }, () => LONG_VERSION),
      events: Array.from({ length: 150 }, () => ({
        name: 'run.finished' as const,
        properties: RUN,
      })),
      visualizations: Array.from({ length: 100 }, () => VISUALIZATION),
    }
    const { requests, dependencies } = harness({
      state: hostState({ install: REPORTED, days: { '2026-10-02': observed } }),
    })

    expect(await report(dependencies)).toEqual({ status: 'done', sentDays: 1 })

    const [request] = requests
    const sent = request?.events.map((event) => event.name) ?? []
    expect(sent.filter((name) => name === 'run.finished')).toHaveLength(150)
    expect(sent.filter((name) => name === 'visualization.shown').length).toBeGreaterThan(0)
    expect(sent.filter((name) => name === 'visualization.shown').length).toBeLessThan(100)
    expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThanOrEqual(262_144)
    expectValidRequests(requests)
  })
})
