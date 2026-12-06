/**
 * A legacy WebSocket MCP connection inside a bundle built with OpenWaggle's main configuration. The
 * transport's `ws` is bundled into the main bundle and the parser of its messages is in the MCP
 * client SDK file beside it, so only a connection from a bundle shows the two work together: this
 * connects to a server on loopback, sends a request and reads the reply. The smoke's last step
 * shows the bundle's own `ws` carried it, not the installed package
 * (`expectNoBunReimplementedPackage`).
 */
import type { JSONRPCMessage } from '@modelcontextprotocol/client'
import { WebSocketServer } from 'ws'
import { LegacyWebSocketClientTransport } from '../../src/main/adapters/mcp/runtime/websocket-transport'
import { uncheckedFields } from '../../src/shared/utils/object-shape'

const REPLY_TIMEOUT_MS = 10_000
const REQUEST_ID = 43
const REQUEST_METHOD = 'ping'

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

/** A server that answers each request with its method, on 127.0.0.1 only. */
async function legacyWebSocketServer() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  const received: string[] = []
  server.on('connection', (socket) => {
    socket.on('message', (data) => {
      const frame = Array.isArray(data) ? Buffer.concat(data) : data
      const text = (Buffer.isBuffer(frame) ? frame : Buffer.from(frame)).toString('utf8')
      received.push(text)
      const { id, method } = uncheckedFields<{ id: unknown; method: unknown }>(JSON.parse(text))
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, result: { answered: method } }))
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.once('listening', resolve)
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw smokeFailure('the legacy WebSocket server has no port')
  }
  return { server, received, port: address.port }
}

export async function checkBundledLegacyWebSocket() {
  const { server, received, port } = await legacyWebSocketServer()
  // Plain ws: is allowed to a loopback address only, which is all this needs.
  const transport = new LegacyWebSocketClientTransport({
    url: new URL(`ws://127.0.0.1:${String(port)}/mcp`),
    headers: {},
  })
  try {
    const replied = new Promise<JSONRPCMessage>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(smokeFailure('the legacy WebSocket server did not answer')),
        REPLY_TIMEOUT_MS,
      )
      transport.onmessage = (message) => {
        clearTimeout(timeout)
        resolve(message)
      }
      transport.onerror = (error) => {
        clearTimeout(timeout)
        reject(smokeFailure(`the legacy WebSocket transport failed: ${error.message}`))
      }
    })
    await transport.start()
    await transport.send({ jsonrpc: '2.0', id: REQUEST_ID, method: REQUEST_METHOD })
    const reply = JSON.stringify(await replied)
    const expected = JSON.stringify({
      jsonrpc: '2.0',
      id: REQUEST_ID,
      result: { answered: REQUEST_METHOD },
    })
    if (reply !== expected) throw smokeFailure(`the legacy WebSocket reply was ${reply}`)
    if (received.length !== 1) {
      throw smokeFailure(`the legacy WebSocket server received ${String(received.length)} messages`)
    }
    return `sent ${REQUEST_METHOD} to a legacy WebSocket server and read its reply`
  } finally {
    await transport.close()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }
}
