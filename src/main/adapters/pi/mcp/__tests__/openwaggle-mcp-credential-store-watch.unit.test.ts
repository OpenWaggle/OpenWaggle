import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const watching = vi.hoisted(() => {
  const state: { readonly listeners: Map<string, (name: string | null) => void> } = {
    listeners: new Map(),
  }
  return state
})

// The operating system's watch, whose events the test sends itself.
vi.mock(import('../../../file-watching/native-file-watch'), () => ({
  watchPathNatively: (
    folder: string,
    _options: unknown,
    onEvent: (name: string | null) => void,
  ) => {
    watching.listeners.set(folder, onEvent)
    return { close: () => watching.listeners.delete(folder), onError: () => () => undefined }
  },
}))

const { createMcpOAuthStateBackend } =
  await import('../../../mcp/credentials/mcp-oauth-state-backend')
const { OpenWaggleMcpCredentialStore } = await import('../openwaggle-mcp-credential-store')

const NAME = 'docs'
const URL_ = 'https://docs.example.com/mcp'
const KEY = `mcp__docs|${URL_}`
const SIGNED_IN = { serverUrl: URL_, tokens: { access_token: 'a', token_type: 'Bearer' } }

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ow-mcp-credential-watch-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

it('reads the sign-ins again on a watch event that names no file, as after an overflow', async () => {
  const piAuthPath = path.join(root, 'pi', 'mcp-auth.json')
  const storePath = path.join(root, 'user-data', 'mcp', 'oauth-states.json')
  mkdirSync(path.dirname(piAuthPath), { recursive: true })
  mkdirSync(path.dirname(storePath), { recursive: true })
  const backend = createMcpOAuthStateBackend({
    piAuthPath,
    storePath,
    encryption: {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (value) => Buffer.from(value),
      decryptStringAsync: async (value) => ({ result: value.toString() }),
    },
  })
  let reads = 0
  const store = new OpenWaggleMcpCredentialStore(
    {
      ...backend,
      withLockAsync: async (fn) => {
        const result = await backend.withLockAsync(fn)
        reads += 1
        return result
      },
    },
    { lockDir: path.join(root, 'locks'), watchedFiles: [storePath, piAuthPath], onError: () => {} },
  )
  try {
    expect(store.tokens(NAME, URL_)).toBeUndefined()
    await vi.waitFor(() => expect(reads).toBe(1))
    const onEvent = watching.listeners.get(path.dirname(piAuthPath))
    expect(onEvent).toBeTypeOf('function')

    writeFileSync(piAuthPath, JSON.stringify({ [KEY]: SIGNED_IN }))
    onEvent?.(null)

    await vi.waitFor(() => expect(store.tokens(NAME, URL_)).toEqual(SIGNED_IN.tokens))
  } finally {
    store.close()
  }
  expect(watching.listeners.size).toBe(0)
})
