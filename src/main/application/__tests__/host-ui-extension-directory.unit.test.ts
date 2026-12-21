import type { HostUiV1Request } from '@shared/types/host-ui-protocol'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it } from 'vitest'
import type { UsageStatisticsObservation } from '../../domain/usage-statistics/usage-statistics-observations'
import { ExtensionDirectoryRepository } from '../../ports/extension-directory-repository'
import { UsageStatisticsRecorder } from '../../ports/usage-statistics-recorder'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'

const LIST = '{"formatVersion":1,"generatedAt":"2026-12-21T00:00:00Z","entries":[]}'

/** What openwaggle.ai answers, and how many times it was asked. */
const network = { offline: false, fetches: 0 }

const repository = Layer.succeed(
  ExtensionDirectoryRepository,
  ExtensionDirectoryRepository.of({
    fetchPublished: () =>
      Effect.suspend(() => {
        network.fetches += 1
        return network.offline ? Effect.fail(new Error('offline')) : Effect.succeed(LIST)
      }),
    readCache: () => Effect.succeed(null),
    writeCache: () => Effect.void,
    readSnapshot: () => Effect.succeed(null),
    readOverride: () => Effect.succeed(null),
  }),
)

const observations: UsageStatisticsObservation[] = []

/** Records like the Host's recorder while statistics are on; its own tests cover the switch. */
const recorder = Layer.succeed(
  UsageStatisticsRecorder,
  UsageStatisticsRecorder.of({
    record: (observation) => Effect.sync(() => void observations.push(observation)),
    recordWhenEnabled: () => Effect.void,
    runStarted: () => Effect.void,
    runFinished: () => Effect.void,
  }),
)

function dispatch(callerId: string, args: HostUiV1Request['args']) {
  const effect = dispatchHostUiRequest({
    caller: { callerId },
    request: {
      contractVersion: 1,
      requestId: 'extension-directory',
      channel: 'extensions:directory',
      args,
    },
  }).pipe(Effect.provide(Layer.merge(repository, recorder)))
  return Effect.runPromise(
    fromAny<Effect.Effect<Effect.Success<typeof effect>, unknown>, typeof effect>(effect),
  )
}

describe('extensions:directory', () => {
  beforeEach(() => {
    observations.length = 0
    network.offline = false
    network.fetches = 0
  })

  it.each(['gui:local-user', 'local-user:cli'])('answers %s with the list', async (callerId) => {
    const result = await dispatch(callerId, [{ kind: 'value', value: { refresh: true } }])
    expect(result.response.result).toMatchObject({
      kind: 'value',
      value: { origin: 'published', directory: { entries: [] }, refreshError: null },
    })
  })

  // Decision Q46: Browse shown counts as the extensions_browsed daily feature flag.
  it('counts extensions_browsed only for a read made while Browse is showing', async () => {
    await dispatch('gui:local-user', [{ kind: 'value', value: {} }])
    await dispatch('gui:local-user', [{ kind: 'value', value: { refresh: true } }])
    expect(observations).toEqual([])

    const result = await dispatch('gui:local-user', [{ kind: 'value', value: { browsing: true } }])

    expect(result.response.result).toMatchObject({ kind: 'value', value: { origin: 'snapshot' } })
    expect(observations).toEqual([{ kind: 'feature', flag: 'extensions_browsed' }])
  })

  // Short review 2 of #675: each time Browse was shown offline, the Host asked openwaggle.ai again.
  it('asks openwaggle.ai nothing more when Browse is shown twice offline', async () => {
    network.offline = true
    await dispatch('gui:local-user', [{ kind: 'value', value: {} }])
    expect(network.fetches).toBe(1)

    for (const value of [{ browsing: true }, { browsing: true, refresh: true }]) {
      const result = await dispatch('gui:local-user', [{ kind: 'value', value }])
      expect(result.response.result).toMatchObject({
        kind: 'value',
        value: { origin: 'snapshot', refreshError: null },
      })
    }
    expect(network.fetches).toBe(1)
  })

  it('refuses a request that is not the directory input', async () => {
    await expect(
      dispatch('gui:local-user', [{ kind: 'value', value: { refresh: 'yes' } }]),
    ).rejects.toThrow(/Invalid extension install request/)
  })
})
