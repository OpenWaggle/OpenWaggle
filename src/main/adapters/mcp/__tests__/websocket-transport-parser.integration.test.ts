import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer } from 'ws'
import { LegacyWebSocketClientTransport } from '../runtime/websocket-transport'

const parser = vi.hoisted(() => {
  const parse = vi.fn((value: unknown) => ({ jsonrpc: '2.0' as const, id: 1, result: { value } }))
  return { parse, load: vi.fn(async () => ({ parseJSONRPCMessage: parse })) }
})

vi.mock('../sdk/mcp-client-sdk', () => ({ loadMcpClientSdk: parser.load }))

const servers: WebSocketServer[] = []
const transports: LegacyWebSocketClientTransport[] = []

beforeEach(() => {
  parser.load.mockClear()
  parser.parse.mockClear()
})

afterEach(async () => {
  await Promise.all(transports.splice(0).map((transport) => transport.close()))
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  )
})

async function listen() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  servers.push(server)
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const address = server.address()
  return { server, port: typeof address === 'object' && address ? address.port : 0 }
}

function transportTo(port: number) {
  const transport = new LegacyWebSocketClientTransport({
    url: new URL(`ws://127.0.0.1:${String(port)}/mcp`),
    headers: {},
    allowInsecurePrivateNetwork: true,
    allowPlainWebSocket: true,
  })
  transports.push(transport)
  return transport
}

describe('the legacy WebSocket transport and the SDK message parser', () => {
  // The SDK is a file of its own in a built app: only a legacy connection that starts loads it.
  it('loads the parser before it connects, and does not connect when the SDK fails to load', async () => {
    const { server, port } = await listen()
    const connections = vi.fn()
    server.on('connection', connections)
    parser.load.mockRejectedValueOnce(new Error('no client SDK module'))
    const transport = transportTo(port)

    expect(parser.load).not.toHaveBeenCalled()
    await expect(transport.start()).rejects.toThrow('no client SDK module')

    expect(connections).not.toHaveBeenCalled()
  })

  // Parsing stays synchronous: what the server sent before it closed arrives before the close.
  it('parses each message the server sends, in order, before the close that follows them', async () => {
    const { server, port } = await listen()
    server.on('connection', (socket) => {
      socket.send(JSON.stringify({ n: 1 }))
      socket.send(JSON.stringify({ n: 2 }))
      socket.close()
    })
    const transport = transportTo(port)
    const events: unknown[] = []
    const closed = new Promise<void>((resolve) => {
      transport.onmessage = (message) => events.push(message)
      transport.onclose = () => {
        events.push('close')
        resolve()
      }
    })

    await transport.start()
    await closed

    expect(events).toEqual([
      { jsonrpc: '2.0', id: 1, result: { value: { n: 1 } } },
      { jsonrpc: '2.0', id: 1, result: { value: { n: 2 } } },
      'close',
    ])
  })
})
