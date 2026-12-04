import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { store, typedHandleMock } = vi.hoisted(() => ({
  store: { savedServices: vi.fn(), save: vi.fn(), remove: vi.fn() },
  typedHandleMock: vi.fn(),
}))

vi.mock('../typed-ipc', () => ({ typedHandle: typedHandleMock }))
vi.mock('../../adapters/web-search/web-search-key-store', () => ({
  webSearchKeyStore: () => store,
}))

import { registerWebSearchHandlers } from '../web-search-handler'

function handler(channel: string) {
  const registration = typedHandleMock.mock.calls.find(
    (candidate: readonly unknown[]) => candidate[0] === channel,
  )
  const handle = registration?.[1]
  if (typeof handle !== 'function') throw new Error(`${channel} is not registered`)
  return (...args: unknown[]) => Effect.runPromise(handle({}, ...args))
}

beforeEach(() => {
  typedHandleMock.mockReset()
  store.savedServices.mockReset().mockResolvedValue(['brave'])
  store.save.mockReset().mockResolvedValue(['brave', 'exa'])
  store.remove.mockReset().mockResolvedValue([])
  registerWebSearchHandlers()
})

describe('web search key IPC', () => {
  it('lists the services with a saved key, saves a key and removes one', async () => {
    await expect(handler('web-search:list-keys')()).resolves.toEqual(['brave'])
    await expect(handler('web-search:save-key')({ service: 'exa', key: 'k' })).resolves.toEqual([
      'brave',
      'exa',
    ])
    expect(store.save).toHaveBeenCalledWith({ service: 'exa', key: 'k' })
    await expect(handler('web-search:remove-key')('brave')).resolves.toEqual([])
  })

  it('refuses a malformed request without touching the store', async () => {
    await expect(handler('web-search:save-key')({ service: 'exa' })).rejects.toThrow()
    await expect(handler('web-search:remove-key')(42)).rejects.toThrow()
    expect(store.save).not.toHaveBeenCalled()
    expect(store.remove).not.toHaveBeenCalled()
  })

  it('says the key was not saved when the keychain refuses, without repeating the key', async () => {
    store.save.mockRejectedValue(new Error('Operating-system encryption is unavailable'))

    const failure = handler('web-search:save-key')({ service: 'exa', key: 'secret-key' })

    await expect(failure).rejects.toThrow(/could not save the Exa key/u)
    await expect(failure).rejects.not.toThrow(/secret-key/u)
  })
})
