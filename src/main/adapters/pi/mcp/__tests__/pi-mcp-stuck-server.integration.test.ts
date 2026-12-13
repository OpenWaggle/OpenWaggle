import { McpClient } from '@earendil-works/pi-mcp'
import { afterEach, describe, expect, it } from 'vitest'
import { McpSessionConnectionPool } from '../../../mcp/pool/mcp-session-connection-pool'
import { openPiMcpUpstream } from '../pi-mcp-upstream'
import { mcpStdioServerArgs } from '../../../../test-support/script-fixtures'

const pools: McpSessionConnectionPool[] = []

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.closeAll()))
})

function spec() {
  const entry = {
    name: 'datadog',
    config: { command: process.execPath, args: mcpStdioServerArgs('stuck-after-first-listing') },
    source: 'test',
  }
  return {
    name: 'datadog',
    fingerprint: 'v1',
    open: () =>
      openPiMcpUpstream({ entry, transport: 'stdio', cwd: process.cwd(), authProvider: undefined }),
  }
}

/** One Run's Pi client: connects over the Session's pooled connection and lists the tools. */
async function run(pool: McpSessionConnectionPool) {
  const client = new McpClient({ name: 'pi', version: '1' })
  await client.connect(pool.lease('session-1', spec()))
  const tools = await client.listTools()
  const result = await client.callTool('whoami', {})
  await client.close()
  const first = result.content[0]
  return { tools: tools.map((tool) => tool.name), pid: first?.type === 'text' ? first.text : '' }
}

describe("A Session's warm MCP connection to a server process that got stuck", () => {
  it('gives the next Run a fresh process instead of the stuck one, without an error', async () => {
    const pool = new McpSessionConnectionPool({})
    pools.push(pool)

    const first = await run(pool)
    const second = await run(pool)

    expect(first.tools).toEqual(['whoami'])
    expect(second.tools).toEqual(['whoami'])
    expect(second.pid).not.toBe(first.pid)
  })
})
