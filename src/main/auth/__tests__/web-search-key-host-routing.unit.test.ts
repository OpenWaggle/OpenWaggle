import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createWebSearchKeyStore,
  type WebSearchKeyStore,
  webSearchKeyStore,
} from '../../adapters/web-search/web-search-key-store'
import { dispatchHostUiRequest } from '../../application/host-ui-request-dispatcher'

const { store, live, keychain } = vi.hoisted(() => {
  /** The store `webSearchKeyStore()` hands out, to the key requests and to a Run's start. */
  const live: { store: unknown } = { store: null }
  return {
    store: { savedServices: vi.fn(), save: vi.fn(), remove: vi.fn() },
    live,
    keychain: {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
      decryptStringAsync: async (value: Buffer) => ({
        result: value.toString().slice('sealed:'.length),
        shouldReEncrypt: false,
      }),
    },
  }
})

vi.mock('electron', () => ({ safeStorage: keychain }))
vi.mock('../../adapters/web-search/web-search-key-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../adapters/web-search/web-search-key-store')>()),
  webSearchKeyStore: () => live.store,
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

let root: string | undefined

afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
  root = undefined
})

beforeEach(() => {
  live.store = store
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

  it('hands a key saved through Settings to the next Run', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'ow-web-search-keys-'))
    const real: WebSearchKeyStore = createWebSearchKeyStore(
      path.join(root, 'web-search-keys.json'),
      keychain,
    )
    live.store = real

    await call('web-search:save-key', { service: 'exa', key: 'exa-key' })

    // A Run's start reads the keys through the same accessor (pi-agent-kernel-adapter.ts).
    await expect(webSearchKeyStore().keys()).resolves.toEqual({ exa: 'exa-key' })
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
