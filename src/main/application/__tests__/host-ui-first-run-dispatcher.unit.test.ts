import type { OllamaConnectOutcome } from '@shared/types/first-run'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { beforeEach, describe, expect, it } from 'vitest'
import type { UsageStatisticsObservation } from '../../domain/usage-statistics/usage-statistics-observations'
import { FirstRunSetup } from '../../ports/first-run-setup'
import { UsageStatisticsRecorder } from '../../ports/usage-statistics-recorder'
import { dispatchHostUiFirstRunOperation } from '../host-ui-first-run-dispatcher'

const recorded: UsageStatisticsObservation[] = []
const connected: (readonly string[])[] = []
const state: { outcome: OllamaConnectOutcome; running: boolean } = {
  outcome: { outcome: 'connected' },
  running: true,
}

function dispatch(
  channel: Parameters<typeof dispatchHostUiFirstRunOperation>[0],
  args: readonly unknown[] = [],
) {
  return Effect.runPromiseExit(
    dispatchHostUiFirstRunOperation(channel, args).pipe(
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
        recordWhenEnabled: (observe) =>
          observe.pipe(
            Effect.flatMap((observation) =>
              Effect.sync(() => observation && recorded.push(observation)),
            ),
          ),
        runStarted: () => Effect.void,
        runFinished: () => Effect.void,
      }),
    ),
  )
}

async function answer(
  channel: Parameters<typeof dispatchHostUiFirstRunOperation>[0],
  args: readonly unknown[] = [],
) {
  const exit = await dispatch(channel, args)
  if (Exit.isFailure(exit)) throw new Error(`${channel} failed`)
  return exit.value
}

describe("the Host's first-run channels", () => {
  beforeEach(() => {
    recorded.length = 0
    connected.length = 0
    state.outcome = { outcome: 'connected' }
    state.running = true
  })

  it('answers the Ollama probe and the sample project folder', async () => {
    expect(await answer('first-run:detect-ollama')).toEqual({ running: true, models: ['phi4'] })
    expect(await answer('first-run:prepare-sample-project')).toBe(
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

      expect(await answer('first-run:connect-ollama')).toEqual(outcome)
      expect(recorded).toEqual(observations)
    },
  )

  it('refuses arguments, so a client cannot name the models to write', async () => {
    expect(Exit.isFailure(await dispatch('first-run:connect-ollama', [['not-pulled']]))).toBe(true)
    expect(connected).toEqual([])
  })

  it('connects the models Ollama reports now', async () => {
    await answer('first-run:connect-ollama')

    expect(connected).toEqual([['phi4']])
  })

  it('writes nothing and records nothing when Ollama stopped meanwhile', async () => {
    state.running = false

    expect(await answer('first-run:connect-ollama')).toMatchObject({ outcome: 'failed' })
    expect(connected).toEqual([])
    expect(recorded).toEqual([])
  })
})
