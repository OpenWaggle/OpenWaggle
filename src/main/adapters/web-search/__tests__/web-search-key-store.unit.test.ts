import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MCP_KEYCHAIN_TIMEOUT_MS } from '../../mcp/mcp-vault-encryption'
import { createWebSearchKeyStore } from '../web-search-key-store'

const keychain = vi.hoisted(() => ({
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) =>
    Buffer.from(`sealed:${Buffer.from(value).toString('hex')}`),
  decryptStringAsync: vi.fn(async (value: Buffer) => ({
    result: Buffer.from(value.toString().slice('sealed:'.length), 'hex').toString(),
    shouldReEncrypt: false,
  })),
}))

vi.mock('electron', () => ({ safeStorage: keychain }))

let root: string
let file: string

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'ow-web-search-keys-'))
  file = path.join(root, 'web-search-keys.json')
  keychain.decryptStringAsync.mockClear()
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('the web search key store', () => {
  it('names the services with a saved key without ever showing a key again', async () => {
    const store = createWebSearchKeyStore(file, keychain)

    await expect(store.save({ service: 'brave', key: '  brave-secret  ' })).resolves.toEqual([
      'brave',
    ])

    await expect(store.savedServices()).resolves.toEqual(['brave'])
    expect(await readFile(file, 'utf8')).not.toContain('brave-secret')
    expect(keychain.decryptStringAsync).not.toHaveBeenCalled()
  })

  it('hands the saved keys to a search, reading each from the keychain once until it changes', async () => {
    const store = createWebSearchKeyStore(file, keychain)
    await store.save({ service: 'exa', key: 'exa-1' })
    await store.save({ service: 'datalab', key: 'datalab-1' })

    await expect(store.keys()).resolves.toEqual({ exa: 'exa-1', datalab: 'datalab-1' })
    await expect(store.keys()).resolves.toEqual({ exa: 'exa-1', datalab: 'datalab-1' })
    expect(keychain.decryptStringAsync).toHaveBeenCalledTimes(2)

    await store.save({ service: 'exa', key: 'exa-2' })
    await expect(store.keys()).resolves.toEqual({ exa: 'exa-2', datalab: 'datalab-1' })
  })

  // Review of PR #580: one key the keychain could not open dropped every key.
  it('drops only a key the keychain cannot open', async () => {
    const store = createWebSearchKeyStore(file, {
      ...keychain,
      decryptStringAsync: async (value: Buffer) =>
        value.toString().endsWith(Buffer.from('exa-1').toString('hex'))
          ? Promise.reject(new Error('Sealed for another account.'))
          : keychain.decryptStringAsync(value),
    })
    await store.save({ service: 'exa', key: 'exa-1' })
    await store.save({ service: 'brave', key: 'brave-1' })

    await expect(store.keys()).resolves.toEqual({ brave: 'brave-1' })
  })

  // Review of PR #580: a keychain that did not answer held up every Run's start for 20 s.
  it('waits once for a keychain that does not answer, and reads again once it has', async () => {
    let stalled = false
    let asked = () => {}
    let answer: (available: boolean) => void = () => {}
    const isAsyncEncryptionAvailable = vi.fn(async () => {
      if (!stalled) return true
      asked()
      return new Promise<boolean>((resolve) => {
        answer = resolve
      })
    })
    const store = createWebSearchKeyStore(file, { ...keychain, isAsyncEncryptionAvailable })
    await store.save({ service: 'exa', key: 'exa-1' })
    const askedBefore = isAsyncEncryptionAvailable.mock.calls.length
    stalled = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const first = store.keys()
      await new Promise<void>((resolve) => {
        asked = resolve
      })
      await vi.advanceTimersByTimeAsync(MCP_KEYCHAIN_TIMEOUT_MS)
      await expect(first).resolves.toEqual({})

      const askedAgain = new Promise<string>((resolve) => {
        asked = () => resolve('asked the keychain again')
      })
      await expect(Promise.race([store.keys(), askedAgain])).resolves.toEqual({})
      expect(isAsyncEncryptionAvailable).toHaveBeenCalledTimes(askedBefore + 1)

      stalled = false
      answer(true)
      await vi.advanceTimersByTimeAsync(0)
      await expect(store.keys()).resolves.toEqual({ exa: 'exa-1' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('removes a key', async () => {
    const store = createWebSearchKeyStore(file, keychain)
    await store.save({ service: 'tavily', key: 't' })

    await expect(store.remove('tavily')).resolves.toEqual([])
    await expect(store.keys()).resolves.toEqual({})
  })

  it('refuses a key for a service that takes none, and an empty key', async () => {
    const store = createWebSearchKeyStore(file, keychain)

    await expect(store.save({ service: 'duckduckgo', key: 'k' })).rejects.toThrow(
      /does not take a key/u,
    )
    await expect(store.save({ service: 'brave', key: '   ' })).rejects.toThrow(/empty/u)
  })
})
