import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadUndici } from '../../undici/undici'

const agents = vi.hoisted(() => {
  const recorded: object[] = []
  return recorded
})

// The process's undici, with an Agent that records how the secure fetch built each one.
vi.mock('../../undici/undici', () => ({
  loadUndici: vi.fn(async () => {
    const undici = await import('undici')
    class RecordingAgent extends undici.Agent {
      constructor(options: ConstructorParameters<typeof undici.Agent>[0]) {
        super(options)
        agents.push(options ?? {})
      }
    }
    return { ...undici, Agent: RecordingAgent }
  }),
}))

let server: Server | undefined

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = undefined
  agents.length = 0
})

async function echoServer() {
  server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => response.end(`echo:${body}`))
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return `http://127.0.0.1:${String(typeof address === 'object' && address ? address.port : 0)}`
}

/**
 * A main bundle keeps undici in a file of its own, which no process loads at startup: the secure
 * fetch asks the process's loader for it when a request first reaches the network, and connects
 * with that undici, the one the web search fork and Pi's dispatcher code get too.
 */
describe('the undici a secure MCP fetch connects with', () => {
  it("is the process's, loaded when the first request reaches the network", async () => {
    const { createSecureMcpFetch } = await import('../runtime/secure-fetch')
    const origin = await echoServer()
    const fetch = createSecureMcpFetch({ baseUrl: new URL(`${origin}/mcp`), allowPlainHttp: true })
    expect(loadUndici).not.toHaveBeenCalled()

    const response = await fetch(`${origin}/mcp`, { method: 'POST', body: 'pinned' })

    await expect(response.text()).resolves.toBe('echo:pinned')
    expect(loadUndici).toHaveBeenCalled()
    expect(agents).toEqual([expect.objectContaining({ allowH2: false })])
    await fetch.close()
  })
})
