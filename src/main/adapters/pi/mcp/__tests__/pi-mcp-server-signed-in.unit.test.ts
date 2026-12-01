import type { McpServerEntry } from '@earendil-works/pi-coding-agent'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  readTokens: vi.fn<(name: string, url: string) => Promise<unknown>>(async () => undefined),
}))

vi.mock('../openwaggle-mcp-credentials', () => ({
  getOpenWaggleMcpCredentials: () => ({ readTokens: mocks.readTokens }),
}))

const { mcpSignedIn } = await import('../pi-mcp-server-oauth')

function server(name: string) {
  const entry: McpServerEntry = {
    name,
    config: { url: `https://${name}.example.com/mcp` },
    source: '/home/user/.pi/agent/mcp.json',
    scope: 'global',
  }
  return entry
}

describe('whether an MCP server is signed in', () => {
  it('reads the sign-in store', async () => {
    mocks.readTokens.mockResolvedValueOnce({ access_token: 'a' })

    await expect(mcpSignedIn(server('docs'))).resolves.toBe(true)
    await expect(mcpSignedIn(server('docs'))).resolves.toBe(false)
  })

  it('is unknown while the store cannot be read, without failing the caller', async () => {
    mocks.readTokens.mockRejectedValueOnce(new Error('The system keychain did not answer in time.'))

    // Settings > MCP lists every server's status: one keychain stall must not blank all of them.
    await expect(mcpSignedIn(server('docs'))).resolves.toBeUndefined()
  })
})
