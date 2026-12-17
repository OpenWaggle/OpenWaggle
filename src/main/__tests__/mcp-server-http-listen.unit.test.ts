import { McpServer } from '@modelcontextprotocol/server'
import { describe, expect, it } from 'vitest'
import { serveDualEraMcpLoopbackHttp } from '../mcp-server-http'

const TOKEN = 'openwaggle-loopback-fixture-token-with-more-than-32-bytes'

const serve = (port: number) =>
  serveDualEraMcpLoopbackHttp({
    factory: () => new McpServer({ name: 'listen-fixture', version: '1.0.0' }),
    port,
    bearerToken: TOKEN,
  })

describe('loopback MCP HTTP server lifetime', () => {
  it("rejects with Node's error when its port is taken", async () => {
    const first = await serve(0)
    try {
      const port = Number(new URL(first.url).port)
      await expect(serve(port)).rejects.toMatchObject({ code: 'EADDRINUSE' })
    } finally {
      await first.close()
    }
  })

  it('stops listening once closed, and closes once', async () => {
    const handle = await serve(0)
    expect(handle.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/u)
    await expect(fetch(handle.url, { method: 'POST' })).resolves.toMatchObject({ status: 401 })

    await Promise.all([handle.close(), handle.close()])
    await expect(fetch(handle.url, { method: 'POST' })).rejects.toThrow()
  })
})
