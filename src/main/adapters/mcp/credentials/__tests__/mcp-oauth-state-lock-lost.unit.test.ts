import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { temporaryTestDirectory } from '../../../../test-support/temporary-test-directory'
import { ProcessFileLockLostError } from '../../process-file-lock'
import { importMcpOAuthLayer } from '../mcp-oauth-layer-import'
import { createMcpOAuthStateBackend, type McpOAuthEncryption } from '../mcp-oauth-state-backend'

const losses = vi.hoisted(() => ({ count: 0 }))
vi.mock('../../process-file-lock', async (importOriginal) => {
  const { withLostProcessFileLocks } =
    await import('../../../../test-support/lost-process-file-lock')
  return withLostProcessFileLocks(await importOriginal(), losses)
})

const encryption: McpOAuthEncryption = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value) => ({ result: value.toString().replace(/^sealed:/, '') }),
}

async function store() {
  const root = await temporaryTestDirectory('ow-mcp-oauth-lost-')
  const options = {
    piAuthPath: path.join(root, '.pi', 'agent', 'mcp-auth.json'),
    storePath: path.join(root, '.openwaggle', 'mcp', 'oauth-states.json'),
    encryption,
  }
  const backend = createMcpOAuthStateBackend(options)
  const signIn = (key: string) =>
    backend.withLockAsync(async (current) => {
      // The store's text with one more key: `current` ends in `}`, or there is none yet.
      const signedInKey = `${JSON.stringify(key)}:{"tokens":{"access_token":"${key}"}}`
      const next =
        current === undefined ? `{${signedInKey}}` : `${current.slice(0, -1)},${signedInKey}}`
      return { result: undefined, next }
    })
  const signedIn = async () =>
    Object.keys(
      await backend.withLockAsync(async (current) => ({
        result: current === undefined ? {} : JSON.parse(current),
      })),
    )
  return { options, signIn, signedIn }
}

describe('an MCP sign-in saved while its file lock was lost', () => {
  it('is saved again over the store as the other process left it', async () => {
    const { signIn, signedIn } = await store()
    await signIn('mcp__kept|https://k')
    losses.count = 1

    await signIn('mcp__docs|https://d')

    expect(await signedIn()).toEqual(['mcp__kept|https://k', 'mcp__docs|https://d'])
  })

  it('fails when the lock is lost again', async () => {
    const { signIn } = await store()
    losses.count = 2

    await expect(signIn('mcp__docs|https://d')).rejects.toBeInstanceOf(ProcessFileLockLostError)
  })

  it("is moved from an older version's store again", async () => {
    const { options, signIn, signedIn } = await store()
    await signIn('mcp__kept|https://k')
    losses.count = 1

    const changed = await importMcpOAuthLayer(options, {
      states: { 'mcp__moved|https://m': { tokens: { access_token: 'moved' } } },
      tombstones: {},
    })

    expect(changed).toBe(true)
    expect(await signedIn()).toEqual(['mcp__kept|https://k', 'mcp__moved|https://m'])
  })
})
