import { mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import lockfile from 'proper-lockfile'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMcpOAuthStateBackend, type McpOAuthEncryption } from '../mcp-oauth-state-backend'

let root: string
let storePath: string
let decrypt: ReturnType<typeof vi.fn<(value: Buffer) => Promise<{ result: string }>>>
let encryption: McpOAuthEncryption

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ow-mcp-oauth-sharing-'))
  storePath = path.join(root, 'user-data', 'mcp', 'oauth-states.json')
  decrypt = vi.fn(async (value: Buffer) => ({ result: value.toString().replace(/^sealed:/, '') }))
  encryption = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value) => Buffer.from(`sealed:${value}`),
    decryptStringAsync: decrypt,
  }
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function backend(lockWaitMs?: number) {
  return createMcpOAuthStateBackend({
    piAuthPath: path.join(root, 'pi', 'mcp-auth.json'),
    storePath,
    encryption,
    ...(lockWaitMs === undefined ? {} : { lockWaitMs }),
  })
}

function read(store: ReturnType<typeof backend>) {
  return store.withLockAsync(async (current) => ({
    result: current === undefined ? {} : JSON.parse(current),
  }))
}

function put(store: ReturnType<typeof backend>, key: string) {
  return store.withLockAsync(async (current) => {
    const states = current === undefined ? {} : JSON.parse(current)
    return { result: undefined, next: JSON.stringify({ ...states, [key]: true }) }
  })
}

describe('the MCP sign-in store shared by processes', () => {
  it('decrypts the store only when another process changed it', async () => {
    const host = backend()
    await put(host, 'a')
    decrypt.mockClear()

    await read(host)
    await read(host)
    await read(host)
    // What this process wrote is known without decrypting it again.
    expect(decrypt).not.toHaveBeenCalled()
    expect(await read(backend())).toEqual({ a: true })
    expect(decrypt).toHaveBeenCalledTimes(1)

    await put(backend(), 'b')
    // Whatever the file system's timestamp resolution, the change is seen.
    utimesSync(storePath, new Date(), new Date(Date.now() + 1_000))
    decrypt.mockClear()
    expect(await read(host)).toEqual({ a: true, b: true })
    expect(decrypt).toHaveBeenCalledTimes(1)
  })

  it('keeps a sign-in another process saved while this one was refreshing', async () => {
    const host = backend()
    const cli = backend()
    await put(host, 'a')

    await host.withLockAsync(async (current) => {
      const states = current === undefined ? {} : JSON.parse(current)
      // Another process signs in to another server while this refresh waits on the network.
      await put(cli, 'b')
      return { result: undefined, next: JSON.stringify({ ...states, a: 'refreshed' }) }
    })

    expect(await read(backend())).toEqual({ a: 'refreshed', b: true })
  })

  it('does not write while another process holds the store lock', async () => {
    const host = backend(50)
    await put(host, 'a')
    const release = await lockfile.lock(storePath, { realpath: false })
    try {
      await expect(put(host, 'b')).rejects.toThrow('another process')
    } finally {
      await release()
    }
    expect(await read(host)).toEqual({ a: true })
  })

  it("never writes the shared store's copy over a store another process created meanwhile", async () => {
    const legacyStorePath = path.join(root, 'shared', 'mcp', 'oauth-states.json')
    const shared = createMcpOAuthStateBackend({
      piAuthPath: path.join(root, 'pi', 'mcp-auth.json'),
      storePath: legacyStorePath,
      encryption,
    })
    await put(shared, 'old')
    const taking = createMcpOAuthStateBackend({
      piAuthPath: path.join(root, 'pi', 'mcp-auth.json'),
      storePath,
      legacyStorePath,
      encryption,
    })
    // While this process decrypts the shared store, another one of this build signs in.
    decrypt.mockImplementationOnce(async (value: Buffer) => {
      await put(backend(), 'new')
      return { result: value.toString().replace(/^sealed:/, '') }
    })

    await read(taking)

    expect(await read(backend())).toEqual({ new: true })
  })
})
