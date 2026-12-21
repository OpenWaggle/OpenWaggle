import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMcpOAuthStateBackend,
  type McpOAuthEncryption,
} from '../../../mcp/credentials/mcp-oauth-state-backend'
import { KeychainTimeoutError } from '../../../mcp/credentials/mcp-oauth-keychain'
import { OpenWaggleMcpCredentialStore } from '../openwaggle-mcp-credential-store'

const NAME = 'docs'
const URL_ = 'https://docs.example.com/mcp'
const KEY = `mcp__docs|${URL_}`
/** How far apart a watch test writes again, with no deadline but the test's. */
const WATCH_POLL_MS = 100
const SIGNED_IN = { serverUrl: URL_, tokens: { access_token: 'a', token_type: 'Bearer' } }

let root: string
let piAuthPath: string
let storePath: string
const stores: OpenWaggleMcpCredentialStore[] = []
/** Stops a watch test's write loop and settles with it, handled; run before the folder goes. */
const writeLoops: (() => Promise<unknown>)[] = []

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

/** `onRead` hears each finished read of the store, with the states it read. */
function storeFor(
  encryption = sealingEncryption().encryption,
  onRead: (read: string | undefined) => void = () => {},
) {
  const backend = createMcpOAuthStateBackend({ piAuthPath, storePath, encryption })
  const store = new OpenWaggleMcpCredentialStore(
    {
      ...backend,
      withLockAsync: async (fn) => {
        let read: string | undefined
        const result = await backend.withLockAsync((current) => {
          read = current
          return fn(current)
        })
        onRead(read)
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

afterEach(async () => {
  // A loop still writing would fail on the removed folder, or a save would make it again.
  for (const stop of writeLoops.splice(0)) await stop()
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

  /**
   * A store that reports its finished reads, to wait for the one a file change starts: `signedIn`
   * resolves once a read found the sign-in. Its one `tokens()` call reads once and starts its watch.
   */
  async function watchingStore() {
    let firstRead = () => {}
    let signedInRead = () => {}
    const first = new Promise<void>((resolve) => (firstRead = resolve))
    const signedIn = new Promise<void>((resolve) => (signedInRead = resolve))
    const store = storeFor(sealingEncryption().encryption, (read) => {
      firstRead()
      if (read?.includes(KEY)) signedInRead()
    })
    // Pi asks while the server waits for a sign-in; the store starts watching then.
    expect(store.tokens(NAME, URL_)).toBeUndefined()
    await first
    return { store, signedIn }
  }

  /**
   * Makes `write` until the watch has the store read the sign-in, with no `tokens()` call between,
   * and no deadline but the test's: on macOS the watch's FSEvents stream starts late and never
   * reports a write made before it runs, and a busy machine can delay its events for a minute
   * (.agents/memory/testing.md). Each write saves the same sign-in.
   */
  async function writeUntilWatchReads(signedIn: Promise<void>, write: () => unknown) {
    let stopped = false
    void signedIn.then(() => (stopped = true))
    const writing = (async () => {
      while (!stopped) {
        await write()
        await Promise.race([signedIn, new Promise((resolve) => setTimeout(resolve, WATCH_POLL_MS))])
      }
    })()
    // Handled at once: a write that fails after a failed test left is not an unhandled rejection.
    const outcome = writing.then(
      () => undefined,
      (error: unknown) => ({ error }),
    )
    // A test that fails stops writing in afterEach, before its folder is removed.
    writeLoops.push(() => {
      stopped = true
      return outcome
    })
    const failedWrite = outcome.then((failed) => {
      if (failed !== undefined) throw failed.error
    })
    await Promise.race([signedIn, failedWrite])
    stopped = true
    await failedWrite
    await new Promise((resolve) => setImmediate(resolve))
  }

  // PR #640: a single write before the watch had started was never reported (flaky on macOS).
  it('sees a sign-in another process saved, once the file changes', async () => {
    const { store, signedIn } = await watchingStore()

    await writeUntilWatchReads(signedIn, () => storeFor().forServer(NAME, URL_).save(SIGNED_IN))

    // A single synchronous answer, as Pi's next turn asks once.
    expect(store.tokens(NAME, URL_)).toEqual(SIGNED_IN.tokens)
  })

  it("sees a sign-in made in Pi's CLI", async () => {
    const { store, signedIn } = await watchingStore()

    await writeUntilWatchReads(signedIn, () =>
      writeFileSync(piAuthPath, JSON.stringify({ [KEY]: SIGNED_IN })),
    )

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
