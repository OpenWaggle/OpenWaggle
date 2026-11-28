import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { withMigratedOAuthState, writeMigratedOAuthState } from '../mcp-migrated-oauth-state'
import { createMcpOAuthStateBackend } from '../mcp-oauth-state-backend'

const KEY = 'mcp__docs|https://docs.example.com/mcp'

describe('adding a migrated sign-in to the merged sign-in states', () => {
  it('adds it next to the other servers', () => {
    const current = JSON.stringify({ other: { tokens: { access_token: 'o' } } })

    const next = withMigratedOAuthState(current, KEY, { tokens: { access_token: 'old' } })

    expect(next && JSON.parse(next)).toEqual({
      other: { tokens: { access_token: 'o' } },
      [KEY]: { tokens: { access_token: 'old' } },
    })
    expect(withMigratedOAuthState(undefined, KEY, { a: 1 })).toBe(
      JSON.stringify({ [KEY]: { a: 1 } }),
    )
  })

  it("never writes over a sign-in the server already has, such as Pi's CLI one", () => {
    const current = JSON.stringify({ [KEY]: { tokens: { access_token: 'from-pi-cli' } } })

    expect(
      withMigratedOAuthState(current, KEY, { tokens: { access_token: 'old' } }),
    ).toBeUndefined()
  })

  it('fails, so it is tried again, when the sign-in could only be kept in memory', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'ow-mcp-migrated-oauth-'))
    const storePath = path.join(root, 'oauth-states.json')
    const backend = createMcpOAuthStateBackend({
      piAuthPath: path.join(root, 'mcp-auth.json'),
      storePath,
      encryption: {
        isAsyncEncryptionAvailable: async () => false,
        encryptStringAsync: async (value) => Buffer.from(value),
        decryptStringAsync: async (value) => ({ result: value.toString() }),
      },
    })

    try {
      await expect(writeMigratedOAuthState(backend, KEY, { tokens: {} })).rejects.toThrow(
        'encryption is unavailable',
      )
      expect(existsSync(storePath)).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
