import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMcpOAuthStateBackend,
  type McpOAuthEncryption,
} from '../../../mcp/credentials/mcp-oauth-state-backend'
import { KeychainTimeoutError } from '../../../mcp/credentials/mcp-oauth-store-file'
import { OpenWaggleMcpCredentialStore } from '../openwaggle-mcp-credential-store'

const NAME = 'docs'
const URL_ = 'https://docs.example.com/mcp'
const KEY = `mcp__docs|${URL_}`
const SIGNED_IN = { serverUrl: URL_, tokens: { access_token: 'a', token_type: 'Bearer' } }

let root: string
let piAuthPath: string
let storePath: string
const stores: OpenWaggleMcpCredentialStore[] = []

function sealingEncryption() {
  const calls = vi.fn()
  const encryption: McpOAuthEncryption = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value) => Buffer.from(`sealed:${value}`),
    decryptStringAsync: async (value) => {
      calls()
      return { result: value.toString().replace(/^sealed:/, '') }
    },
  }
  return { encryption, calls }
}

function storeFor(encryption = sealingEncryption().encryption, onRead = () => {}) {
  const backend = createMcpOAuthStateBackend({ piAuthPath, storePath, encryption })
  const store = new OpenWaggleMcpCredentialStore(
    {
      ...backend,
      withLockAsync: async (fn) => {
        const result = await backend.withLockAsync(fn)
        onRead()
        return result
      },
    },
    {
      lockDir: path.join(root, 'locks'),
      watchedFiles: [storePath, piAuthPath],
      onError: () => {},
    },
  )
  stores.push(store)
  return store
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ow-mcp-credential-store-'))
  piAuthPath = path.join(root, 'pi', 'mcp-auth.json')
  storePath = path.join(root, 'user-data', 'mcp', 'oauth-states.json')
  mkdirSync(path.dirname(piAuthPath), { recursive: true })
  mkdirSync(path.dirname(storePath), { recursive: true })
})

afterEach(() => {
  for (const store of stores.splice(0)) store.close()
  rmSync(root, { recursive: true, force: true })
})

describe("OpenWaggle's MCP sign-in store for Pi", () => {
  it('saves and loads a sign-in without the synchronous backend', async () => {
    const store = storeFor()
    const server = store.forServer(NAME, URL_)

    await server.save(SIGNED_IN)

    await expect(server.load()).resolves.toEqual(SIGNED_IN)
    await expect(storeFor().forServer(NAME, URL_).load()).resolves.toEqual(SIGNED_IN)
    expect(server.withRefreshLock).toBeTypeOf('function')
  })

  it('answers tokens() synchronously with a save as soon as it is made', async () => {
    const store = storeFor()
    expect(store.tokens(NAME, URL_)).toBeUndefined()

    await store.forServer(NAME, URL_).save(SIGNED_IN)

    expect(store.tokens(NAME, URL_)).toEqual(SIGNED_IN.tokens)
  })

  /** A store that counts its finished reads, to wait for the one a file change starts. */
  function watchingStore() {
    const reads = { count: 0 }
    const store = storeFor(sealingEncryption().encryption, () => (reads.count += 1))
    // Pi asks while the server waits for a sign-in; the store starts watching then.
    expect(store.tokens(NAME, URL_)).toBeUndefined()
    return { store, reads }
  }

  async function nextRead(reads: { count: number }, before: number) {
    await vi.waitFor(() => expect(reads.count).toBeGreaterThan(before))
    await new Promise((resolve) => setImmediate(resolve))
  }

  it('sees a sign-in another process saved, once the file changes', async () => {
    const { store, reads } = watchingStore()
    await nextRead(reads, 0)
    const before = reads.count

    await storeFor().forServer(NAME, URL_).save(SIGNED_IN)
    await nextRead(reads, before)

    // A single synchronous answer, as Pi's next turn asks once.
    expect(store.tokens(NAME, URL_)).toEqual(SIGNED_IN.tokens)
  })

  it("sees a sign-in made in Pi's CLI", async () => {
    const { store, reads } = watchingStore()
    await nextRead(reads, 0)
    const before = reads.count

    writeFileSync(piAuthPath, JSON.stringify({ [KEY]: SIGNED_IN }))
    await nextRead(reads, before)

    expect(store.tokens(NAME, URL_)).toEqual(SIGNED_IN.tokens)
  })

  it('removes a sign-in before any later read, for Pi’s synchronous sign-out', async () => {
    const store = storeFor()
    const server = store.forServer(NAME, URL_)
    await server.save(SIGNED_IN)

    expect(store.remove(NAME, URL_)).toBe(true)

    expect(store.tokens(NAME, URL_)).toBeUndefined()
    await expect(server.load()).resolves.toBeUndefined()
    await expect(storeFor().forServer(NAME, URL_).load()).resolves.toBeUndefined()
    expect(store.remove(NAME, URL_)).toBe(false)
  })

  it('removes a sign-in and says whether there was one', async () => {
    const store = storeFor()
    await store.forServer(NAME, URL_).save(SIGNED_IN)

    await expect(store.removeSignIn(NAME, URL_)).resolves.toBe(true)
    await expect(store.removeSignIn(NAME, URL_)).resolves.toBe(false)
    await expect(store.readTokens(NAME, URL_)).resolves.toBeUndefined()
  })

  it('lets the first server load take over state stored under the URL alone, as Pi does', async () => {
    writeFileSync(piAuthPath, JSON.stringify({ [URL_]: SIGNED_IN }))
    const store = storeFor()

    await expect(store.readTokens(NAME, URL_)).resolves.toEqual(SIGNED_IN.tokens)
    await expect(store.forServer(NAME, URL_).load()).resolves.toEqual(SIGNED_IN)
    await expect(store.forServer('other', URL_).load()).resolves.toBeUndefined()
  })

  it('keeps both of two sign-ins saved at once by two processes', async () => {
    await Promise.all([
      storeFor().forServer(NAME, URL_).save(SIGNED_IN),
      storeFor()
        .forServer('other', 'https://other.example.com/mcp')
        .save({ serverUrl: 'https://other.example.com/mcp' }),
    ])

    const store = storeFor()
    await expect(store.forServer(NAME, URL_).load()).resolves.toEqual(SIGNED_IN)
    await expect(store.forServer('other', 'https://other.example.com/mcp').load()).resolves.toEqual(
      { serverUrl: 'https://other.example.com/mcp' },
    )
  })

  it('does not reach the keychain when constructed or asked synchronously', async () => {
    const { encryption, calls } = sealingEncryption()
    await storeFor().forServer(NAME, URL_).save(SIGNED_IN)

    const store = storeFor(encryption)
    store.tokens(NAME, URL_)
    store.remove('absent', URL_)

    expect(calls).not.toHaveBeenCalled()
  })

  it('leaves what it knew in place when a save fails', async () => {
    const store = storeFor()
    await store.forServer(NAME, URL_).save(SIGNED_IN)
    const unreadable = storeFor({
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (value) => Buffer.from(value),
      decryptStringAsync: async () => {
        throw new Error('Error while decrypting the ciphertext provided to safeStorage.')
      },
    })

    await expect(
      unreadable.forServer('other', 'https://other.example.com/mcp').save(SIGNED_IN),
    ).rejects.toThrow('cannot be decrypted')
    // Pi's synchronous read does not report the sign-in that was never saved.
    expect(unreadable.tokens('other', 'https://other.example.com/mcp')).toBeUndefined()
    await expect(store.forServer(NAME, URL_).load()).resolves.toEqual(SIGNED_IN)
  })

  it('fails a load, never reads as signed out, while the keychain does not answer', async () => {
    const sealing = sealingEncryption().encryption
    await storeFor(sealing).forServer(NAME, URL_).save(SIGNED_IN)
    let answers = false
    const store = storeFor({
      ...sealing,
      decryptStringAsync: (value) =>
        answers
          ? sealing.decryptStringAsync(value)
          : Promise.reject(new KeychainTimeoutError('The system keychain did not answer in time.')),
    })
    const server = store.forServer(NAME, URL_)

    // Pi's connection then fails with this error and tries again on its next call. An empty
    // load would have marked the server as needing a new sign-in.
    await expect(server.load()).rejects.toBeInstanceOf(KeychainTimeoutError)
    answers = true

    await expect(server.load()).resolves.toEqual(SIGNED_IN)
  })
})
