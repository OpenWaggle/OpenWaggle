import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatchHostUiRequest } from '../../application/host-ui-request-dispatcher'

const { store } = vi.hoisted(() => ({
  store: { savedServices: vi.fn(), save: vi.fn(), remove: vi.fn() },
}))

vi.mock('../../adapters/web-search/web-search-key-store', () => ({
  webSearchKeyStore: () => store,
}))

/** The fakes provide what these operations use; the dispatcher's type names every Host service. */
function runInHost<A>(effect: Effect.Effect<A, unknown, unknown>) {
  return Effect.runPromise(fromAny<Effect.Effect<A, unknown>, typeof effect>(effect))
}

type KeyChannel = 'web-search:list-keys' | 'web-search:save-key' | 'web-search:remove-key'

function call(channel: KeyChannel, ...args: unknown[]) {
  return runInHost(
    dispatchHostUiRequest({
      caller: { callerId: 'gui:local-user' },
      negotiatedRevision: LOCAL_SESSION_MACHINE_WORK_REVISION,
      request: {
        contractVersion: 1,
        requestId: `request-${channel}`,
        channel,
        args: args.map((value) => ({ kind: 'value' as const, value })),
      },
    }),
  ).then((response) =>
    response.response.result.kind === 'value' ? response.response.result.value : undefined,
  )
}

beforeEach(() => {
  store.savedServices.mockReset().mockResolvedValue(['brave'])
  store.save.mockReset().mockResolvedValue(['brave', 'exa'])
  store.remove.mockReset().mockResolvedValue([])
})

// The Host reads the keys when a Run starts, so it is the one process that writes them (ADR 0079).
describe('web search keys in the Session Host', () => {
  it('lists the services with a saved key, saves a key and removes one', async () => {
    await expect(call('web-search:list-keys')).resolves.toEqual(['brave'])
    await expect(call('web-search:save-key', { service: 'exa', key: 'k' })).resolves.toEqual([
      'brave',
      'exa',
    ])
    expect(store.save).toHaveBeenCalledWith({ service: 'exa', key: 'k' })
    await expect(call('web-search:remove-key', 'brave')).resolves.toEqual([])
  })

  it('refuses a malformed request without touching the store', async () => {
    await expect(call('web-search:save-key', { service: 'exa' })).rejects.toThrow(
      'A web search key needs a service.',
    )
    await expect(call('web-search:remove-key', 42)).rejects.toThrow()
    await expect(call('web-search:list-keys', 'extra')).rejects.toThrow()
    expect(store.save).not.toHaveBeenCalled()
    expect(store.remove).not.toHaveBeenCalled()
  })

  it('says the key was not saved when the keychain refuses, without repeating the key', async () => {
    store.save.mockRejectedValue(new Error('Operating-system encryption is unavailable'))

    const failure = call('web-search:save-key', { service: 'exa', key: 'secret-key' })

    await expect(failure).rejects.toThrow(/could not save the Exa key/u)
    await expect(failure).rejects.not.toThrow(/secret-key/u)
  })
})
