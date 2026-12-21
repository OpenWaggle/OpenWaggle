import { createServer as createHttpServer } from 'node:http'
import { createServer, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMcpServerFetch, MCP_FETCH_CLOSE_GRACE_MS } from '../mcp-server-fetch'

const SERVER = 'https://mcp.internal.example:8443/mcp'
const PRIVATE_TOKEN_ENDPOINT = 'https://10.20.30.40/realms/x/protocol/openid-connect/token'
const PLAIN_TOKEN_ENDPOINT = 'http://10.20.30.40/realms/x/protocol/openid-connect/token'
const NETWORK_REFUSAL = /private|forbidden|not allowed|require/i

/** Stands in for the network: a request that passes the checks is answered here, not sent. */
function answered() {
  return vi.fn(async () => new Response('{}', { status: 200 }))
}

async function failureOf(fetch: ReturnType<typeof createMcpServerFetch>, url: string) {
  const outcome = await fetch(url, { method: 'POST' }).then(
    () => 'sent',
    (caught: unknown) => (caught instanceof Error ? caught.message : String(caught)),
  )
  await fetch.close()
  return outcome
}

let server: Server | undefined
const sockets = new Set<Socket>()

afterEach(async () => {
  vi.useRealTimers()
  for (const socket of sockets) socket.destroy()
  sockets.clear()
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = undefined
})

describe("the fetch of an MCP server's HTTP transport", () => {
  it('refuses a private-network host that is neither the server nor its authorization server', async () => {
    const network = answered()

    const outcome = await failureOf(
      createMcpServerFetch(SERVER, { fetchFn: network }),
      PRIVATE_TOKEN_ENDPOINT,
    )

    expect(outcome).toMatch(NETWORK_REFUSAL)
    expect(network).not.toHaveBeenCalled()
  })

  it.each([
    [
      'configured',
      { authServerMetadataUrl: 'https://10.20.30.40/realms/x/.well-known/openid-configuration' },
    ],
    ['discovered', { discovered: ['https://10.20.30.40/realms/x'] }],
  ])(
    'reaches a private-network authorization server the user %s, also over plain http',
    async (_how, hosts) => {
      const authorizationServers = () => [
        ...('authServerMetadataUrl' in hosts ? [hosts.authServerMetadataUrl] : []),
        ...('discovered' in hosts ? hosts.discovered : []),
      ]

      for (const url of [PRIVATE_TOKEN_ENDPOINT, PLAIN_TOKEN_ENDPOINT]) {
        const network = answered()
        const fetch = createMcpServerFetch(SERVER, { authorizationServers, fetchFn: network })
        expect(await failureOf(fetch, url)).toBe('sent')
        expect(network).toHaveBeenCalledWith(
          new URL(url),
          expect.anything(),
          expect.objectContaining({ address: '10.20.30.40' }),
        )
      }
    },
  )

  it('closes without waiting out a connection that never answers', async () => {
    // On a clock only the test moves, undici's connect timeout (10 s) never ends the request, and
    // the close's grace ends when the test says, however busy the machine is.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let connected = () => {}
    const connection = new Promise<void>((resolve) => (connected = resolve))
    // Accepts the connection and never answers the TLS handshake, like a stuck network.
    server = createServer((socket) => {
      sockets.add(socket)
      connected()
    })
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    const fetch = createMcpServerFetch(`https://127.0.0.1:${String(port)}/mcp`)
    const request = fetch(`https://127.0.0.1:${String(port)}/mcp`, { method: 'POST' }).catch(
      () => 'failed',
    )
    await connection

    const closing = fetch.close().then(() => 'closed')
    await vi.advanceTimersByTimeAsync(MCP_FETCH_CLOSE_GRACE_MS - 1)
    await expect(Promise.race([closing, Promise.resolve('waiting')])).resolves.toBe('waiting')
    await vi.advanceTimersByTimeAsync(1)

    // Ended with the close, once its grace is over: no other timer has run.
    await expect(closing).resolves.toBe('closed')
    await expect(request).resolves.toBe('failed')
  })

  it("ends a streaming body it no longer waits for, even without the caller's signal", async () => {
    // An SSE stream: the headers and one event arrive, then the server goes quiet.
    const http = createHttpServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('data: hi\n\n')
    })
    server = http
    http.on('connection', (socket) => sockets.add(socket))
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    const address = http.address()
    const url = `http://127.0.0.1:${String(typeof address === 'object' && address ? address.port : 0)}`
    const fetch = createMcpServerFetch(`${url}/mcp`)
    const response = await fetch(`${url}/sse`, { method: 'GET' })
    const reader = response.body?.getReader()
    await reader?.read()
    const rest = reader?.read().then(
      () => 'ended',
      () => 'ended',
    )
    // The close's grace ends when the test says, however busy the machine is.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    // Checks only that the close ends the body; the never-answers test bounds the grace.
    const closing = fetch.close()
    await vi.advanceTimersByTimeAsync(MCP_FETCH_CLOSE_GRACE_MS)
    await closing

    await expect(rest).resolves.toBe('ended')
    // Nothing reaches the server once the fetch is closed.
    const connections = sockets.size
    await expect(fetch(`${url}/mcp`, { method: 'POST' })).rejects.toThrow('closed')
    expect(sockets.size).toBe(connections)
  })

  it('sends nothing to another host whose check was still running when it closed', async () => {
    const network = answered()
    let discovered = (_hosts: readonly string[]) => {}
    // The authorization servers are read from a saved discovery, which answers late.
    const authorizationServers = () =>
      new Promise<readonly string[]>((resolve) => {
        discovered = resolve
      })
    const fetch = createMcpServerFetch(SERVER, { authorizationServers, fetchFn: network })

    const request = fetch(PRIVATE_TOKEN_ENDPOINT, { method: 'POST' })
    await fetch.close()
    discovered(['https://10.20.30.40/realms/x'])

    await expect(request).rejects.toThrow('The MCP connection was closed.')
    expect(network).not.toHaveBeenCalled()
  })
})
