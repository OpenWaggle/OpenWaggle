import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMcpOAuthStateBackend, type McpOAuthEncryption } from '../mcp-oauth-state-backend'

let root: string
let piAuthPath: string
let storePath: string

const encryption: McpOAuthEncryption = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value) => ({ result: value.toString().replace(/^sealed:/, '') }),
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ow-mcp-oauth-'))
  piAuthPath = path.join(root, '.pi', 'agent', 'mcp-auth.json')
  storePath = path.join(root, '.openwaggle', 'mcp', 'oauth-states.json')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function writePi(states: Record<string, unknown>) {
  mkdirSync(path.dirname(piAuthPath), { recursive: true })
  writeFileSync(piAuthPath, JSON.stringify(states))
}

function piText() {
  return readFileSync(piAuthPath, 'utf8')
}

function read(backend: ReturnType<typeof createMcpOAuthStateBackend>) {
  return backend.withLockAsync(async (current) => ({
    result: current === undefined ? {} : JSON.parse(current),
  }))
}

function update(
  backend: ReturnType<typeof createMcpOAuthStateBackend>,
  change: (states: Record<string, unknown>) => void,
) {
  return backend.withLockAsync(async (current) => {
    const states: Record<string, unknown> = current === undefined ? {} : JSON.parse(current)
    change(states)
    return { result: undefined, next: JSON.stringify(states) }
  })
}

describe('MCP OAuth state backend', () => {
  it("falls back to Pi's sign-ins and keeps OpenWaggle's own first", async () => {
    writePi({
      'mcp__sentry|https://s': { tokens: { access_token: 'pi' } },
      'mcp__other|https://o': { tokens: { access_token: 'o' } },
    })
    const backend = createMcpOAuthStateBackend({ piAuthPath, storePath, encryption })

    await update(backend, (states) => {
      states['mcp__sentry|https://s'] = { tokens: { access_token: 'refreshed' } }
    })

    expect(await read(backend)).toEqual({
      'mcp__sentry|https://s': { tokens: { access_token: 'refreshed' } },
      'mcp__other|https://o': { tokens: { access_token: 'o' } },
    })
  })

  it("never writes Pi's file, and stores OpenWaggle's states encrypted", async () => {
    writePi({ 'mcp__a|https://a': { tokens: { access_token: 'pi' } } })
    const before = piText()
    const backend = createMcpOAuthStateBackend({ piAuthPath, storePath, encryption })

    await update(backend, (states) => {
      states['mcp__b|https://b'] = { tokens: { access_token: 'secret-token' } }
    })

    expect(piText()).toBe(before)
    const stored = readFileSync(storePath, 'utf8')
    expect(stored).not.toContain('secret-token')
    expect(JSON.parse(stored)).toEqual({ version: 1, encrypted: expect.any(String) })
  })

  it("hides a signed-out Pi sign-in until Pi's file changes it", async () => {
    writePi({ 'mcp__a|https://a': { tokens: { access_token: 'old' } } })
    const backend = createMcpOAuthStateBackend({ piAuthPath, storePath, encryption })

    await update(backend, (states) => {
      delete states['mcp__a|https://a']
    })
    expect(await read(backend)).toEqual({})

    writePi({ 'mcp__a|https://a': { tokens: { access_token: 'signed in again with pi' } } })
    expect(await read(backend)).toEqual({
      'mcp__a|https://a': { tokens: { access_token: 'signed in again with pi' } },
    })
  })

  it('removes a key OpenWaggle stored itself', async () => {
    const backend = createMcpOAuthStateBackend({ piAuthPath, storePath, encryption })
    await update(backend, (states) => {
      states['mcp__a|https://a'] = { tokens: { access_token: 'x' } }
    })

    await update(backend, (states) => {
      delete states['mcp__a|https://a']
    })

    expect(await read(backend)).toEqual({})
  })

  it('keeps sign-ins in memory only when OS encryption is unavailable', async () => {
    const warnings: string[] = []
    const backend = createMcpOAuthStateBackend({
      piAuthPath,
      storePath,
      encryption: { ...encryption, isAsyncEncryptionAvailable: async () => false },
      onWarning: (message) => warnings.push(message),
    })

    await update(backend, (states) => {
      Object.assign(states, { k: { tokens: { access_token: 'memory' } } })
    })

    expect(await read(backend)).toEqual({ k: { tokens: { access_token: 'memory' } } })
    expect(() => readFileSync(storePath)).toThrow()
    expect(warnings).toHaveLength(1)
  })

  it('serializes asynchronous updates', async () => {
    const backend = createMcpOAuthStateBackend({ piAuthPath, storePath, encryption })
    const add = (key: string) =>
      backend.withLockAsync(async (current) => {
        const states: Record<string, unknown> = current === undefined ? {} : JSON.parse(current)
        await Promise.resolve()
        states[key] = true
        return { result: key, next: JSON.stringify(states) }
      })

    await Promise.all([add('a'), add('b')])

    expect(await read(backend)).toEqual({ a: true, b: true })
  })

  it('moves a store it cannot parse aside, starts fresh, and says so once', async () => {
    writePi({ 'mcp__docs|https://docs.example/mcp': { serverUrl: 'https://docs.example/mcp' } })
    mkdirSync(path.dirname(storePath), { recursive: true })
    writeFileSync(storePath, '{"version": 1, "encr')
    const warnings: string[] = []
    const backend = createMcpOAuthStateBackend({
      piAuthPath,
      storePath,
      encryption,
      onWarning: (message) => warnings.push(message),
    })

    expect(await read(backend)).toEqual({
      'mcp__docs|https://docs.example/mcp': { serverUrl: 'https://docs.example/mcp' },
    })
    expect(await read(backend)).toEqual({
      'mcp__docs|https://docs.example/mcp': { serverUrl: 'https://docs.example/mcp' },
    })

    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('could not be read')
    const kept = readdirSync(path.dirname(storePath)).filter((name) => name.includes('unreadable'))
    expect(kept).toHaveLength(1)
    expect(existsSync(storePath)).toBe(false)
  })
})

describe('the encrypted store cache', () => {
  /**
   * The store as this build writes it, holding one token whose text keeps the file's size, and
   * the 13-digit time its sign-in was written.
   */
  function storeText(token: string) {
    const layer = JSON.stringify({
      states: { srv: { token } },
      tombstones: {},
      writtenAt: { srv: 1_700_000_000_000 },
    })
    const encrypted = Buffer.from(`sealed:${layer}`).toString('base64')
    return `${JSON.stringify({ version: 1, encrypted }, null, 2)}\n`
  }

  it('reads a same-size rewrite in place made within the same millisecond', async () => {
    const backend = createMcpOAuthStateBackend({ piAuthPath, storePath, encryption })
    await update(backend, (states) => {
      states.srv = { token: 't1' }
    })
    expect(await read(backend)).toEqual({ srv: { token: 't1' } })
    const before = statSync(storePath)

    writeFileSync(storePath, storeText('t2'))
    // Same inode and size, and the same whole millisecond: only the fraction differs.
    const wholeMs = Math.floor(before.mtimeMs)
    const fraction = before.mtimeMs - wholeMs === 0.5 ? 0.25 : 0.5
    utimesSync(storePath, before.atime, (wholeMs + fraction) / 1000)
    const after = statSync(storePath)
    expect([after.ino, after.size, Math.floor(after.mtimeMs)]).toEqual([
      before.ino,
      before.size,
      wholeMs,
    ])

    expect(await read(backend)).toEqual({ srv: { token: 't2' } })
  })
})
