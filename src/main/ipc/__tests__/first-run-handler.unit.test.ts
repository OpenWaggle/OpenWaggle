import type { OllamaConnectOutcome } from '@shared/types/first-run'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsageStatisticsObservation } from '../../domain/usage-statistics/usage-statistics-observations'
import { FirstRunSetup } from '../../ports/first-run-setup'
import { UsageStatisticsRecorder } from '../../ports/usage-statistics-recorder'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const recorded: UsageStatisticsObservation[] = []
const connected: (readonly string[])[] = []
const state: { outcome: OllamaConnectOutcome; running: boolean } = {
  outcome: { outcome: 'connected' },
  running: true,
}

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    },
    on: vi.fn(),
  },
}))

vi.mock('../../gui-runtime', () => {
  type Services = FirstRunSetup | UsageStatisticsRecorder
  const provide = (effect: Effect.Effect<unknown, unknown, Services>) =>
    effect.pipe(
      Effect.provideService(FirstRunSetup, {
        detectOllama: () =>
          Effect.sync(() =>
            state.running ? { running: true, models: ['phi4'] } : { running: false, models: [] },
          ),
        connectOllama: (models) =>
          Effect.sync(() => {
            connected.push(models)
            return state.outcome
          }),
        prepareSampleProject: () => Effect.succeed('/data/sample-projects/openwaggle-sample'),
      }),
      Effect.provideService(UsageStatisticsRecorder, {
        record: (observation) => Effect.sync(() => recorded.push(observation)),
        runStarted: () => Effect.void,
        runFinished: () => Effect.void,
      }),
    )
  return {
    runGuiEffect: (effect: Effect.Effect<unknown, unknown, Services>) =>
      Effect.runPromise(provide(effect)),
    runGuiEffectExit: (effect: Effect.Effect<unknown, unknown, Services>) =>
      Effect.runPromiseExit(provide(effect)),
  }
})

vi.mock('../../logger', () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}))

import { registerFirstRunHandlers } from '../first-run-handler'

describe('first-run IPC handlers', () => {
  beforeEach(() => {
    handlers.clear()
    recorded.length = 0
    connected.length = 0
    state.outcome = { outcome: 'connected' }
    state.running = true
    registerFirstRunHandlers()
  })

  it('answers the Ollama probe and the sample project folder', async () => {
    expect(await handlers.get('first-run:detect-ollama')?.({})).toEqual({
      running: true,
      models: ['phi4'],
    })
    expect(await handlers.get('first-run:prepare-sample-project')?.({})).toBe(
      '/data/sample-projects/openwaggle-sample',
    )
  })

  it.each([
    [{ outcome: 'connected' } as const, [{ kind: 'provider-connected' }]],
    [{ outcome: 'already-configured' } as const, []],
    [{ outcome: 'failed', message: 'models.json is not JSON' } as const, []],
  ])(
    'counts a provider connected for the onboarding report only when Ollama was added (%o)',
    async (outcome, observations) => {
      state.outcome = outcome

      expect(await handlers.get('first-run:connect-ollama')?.({})).toEqual(outcome)
      expect(recorded).toEqual(observations)
    },
  )

  it('connects only the models Ollama reports now, whatever the window sends', async () => {
    await handlers.get('first-run:connect-ollama')?.({}, ['not-pulled'])

    expect(connected).toEqual([['phi4']])
  })

  it('writes nothing and records nothing when Ollama stopped meanwhile', async () => {
    state.running = false

    expect(await handlers.get('first-run:connect-ollama')?.({})).toMatchObject({
      outcome: 'failed',
    })
    expect(connected).toEqual([])
    expect(recorded).toEqual([])
  })
})
