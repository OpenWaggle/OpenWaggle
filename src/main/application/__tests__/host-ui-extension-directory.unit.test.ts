import type { HostUiV1Request } from '@shared/types/host-ui-protocol'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import { ExtensionDirectoryRepository } from '../../ports/extension-directory-repository'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'

const LIST = '{"formatVersion":1,"generatedAt":"2026-12-21T00:00:00Z","entries":[]}'

const repository = Layer.succeed(
  ExtensionDirectoryRepository,
  ExtensionDirectoryRepository.of({
    fetchPublished: () => Effect.succeed(LIST),
    readCache: () => Effect.succeed(null),
    writeCache: () => Effect.void,
    readSnapshot: () => Effect.succeed(null),
    readOverride: () => Effect.succeed(null),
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
  }).pipe(Effect.provide(repository))
  return Effect.runPromise(
    fromAny<Effect.Effect<Effect.Success<typeof effect>, unknown>, typeof effect>(effect),
  )
}

describe('extensions:directory', () => {
  it.each(['gui:local-user', 'local-user:cli'])('answers %s with the list', async (callerId) => {
    const result = await dispatch(callerId, [{ kind: 'value', value: { refresh: true } }])
    expect(result.response.result).toMatchObject({
      kind: 'value',
      value: { origin: 'published', directory: { entries: [] }, refreshError: null },
    })
  })

  it('refuses a request that is not the directory input', async () => {
    await expect(
      dispatch('gui:local-user', [{ kind: 'value', value: { refresh: 'yes' } }]),
    ).rejects.toThrow(/Invalid extension install request/)
  })
})
