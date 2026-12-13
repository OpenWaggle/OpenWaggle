/**
 * A legacy SSE MCP connection inside a bundle built with OpenWaggle's main configuration. The SDK's
 * SSE transport is in the MCP client SDK file beside the main bundle, with the `eventsource`
 * package only it uses, so only a connection shows the file's copy works: this opens the event
 * stream of a server on loopback, learns where to post from its `endpoint` event, posts a request
 * there, and reads the reply from the stream.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { JSONRPCMessage } from '@modelcontextprotocol/client'
import { createLegacySseClientTransport } from '../../src/main/adapters/mcp/runtime/legacy-sse-client-transport'
import { uncheckedFields } from '../../src/shared/utils/object-shape'

const REPLY_TIMEOUT_MS = 10_000
const STREAM_PATH = '/sse'
const POST_PATH = '/messages'
const HTTP_OK = 200
const HTTP_ACCEPTED = 202
const HTTP_NOT_FOUND = 404
const REQUEST_ID = 41
const REQUEST_METHOD = 'ping'

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

async function bodyOf(request: IncomingMessage) {
  request.setEncoding('utf8')
  let body = ''
  for await (const chunk of request) body += String(chunk)
  return body
}

/** A pre-Streamable-HTTP MCP server: one event stream, and a path to post requests to. */
function legacySseServer() {
  let stream: ServerResponse | undefined
  const posted: string[] = []
  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === STREAM_PATH) {
      stream = response
      response.writeHead(HTTP_OK, { 'content-type': 'text/event-stream' })
      response.write(`event: endpoint\ndata: ${POST_PATH}\n\n`)
      return
    }
    if (request.method !== 'POST' || request.url !== POST_PATH) {
      response.writeHead(HTTP_NOT_FOUND).end()
      return
    }
    void bodyOf(request).then((body) => {
      posted.push(body)
      const { id, method } = uncheckedFields<{ id: unknown; method: unknown }>(JSON.parse(body))
      response.writeHead(HTTP_ACCEPTED).end()
      const reply = JSON.stringify({ jsonrpc: '2.0', id, result: { answered: method } })
      stream?.write(`event: message\ndata: ${reply}\n\n`)
    })
  })
  return { server, posted, endStream: () => stream?.end() }
}

function listening(server: ReturnType<typeof createServer>) {
  return new Promise<number>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(smokeFailure('the legacy SSE server has no port'))
        return
      }
      resolve(address.port)
    })
  })
}

export async function checkBundledLegacySse() {
  const { server, posted, endStream } = legacySseServer()
  const port = await listening(server)
  try {
    const transport = await createLegacySseClientTransport(
      new URL(`http://127.0.0.1:${port}${STREAM_PATH}`),
      {},
    )
    const replied = new Promise<JSONRPCMessage>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(smokeFailure('the legacy SSE server did not answer over the stream')),
        REPLY_TIMEOUT_MS,
      )
      transport.onmessage = (message) => {
        clearTimeout(timeout)
        resolve(message)
      }
      transport.onerror = (error) => {
        clearTimeout(timeout)
        reject(smokeFailure(`the legacy SSE transport failed: ${error.message}`))
      }
    })
    await transport.start()
    await transport.send({ jsonrpc: '2.0', id: REQUEST_ID, method: REQUEST_METHOD })
    const reply = JSON.stringify(await replied)
    await transport.close()
    const expected = JSON.stringify({
      jsonrpc: '2.0',
      id: REQUEST_ID,
      result: { answered: REQUEST_METHOD },
    })
    if (reply !== expected) throw smokeFailure(`the legacy SSE reply was ${reply}`)
    if (posted.length !== 1) {
      throw smokeFailure(`the legacy SSE server was posted ${posted.length} requests`)
    }
    return `posted ${REQUEST_METHOD} to a legacy SSE server's endpoint and read its reply from the stream`
  } finally {
    endStream()
    server.closeAllConnections()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }
}
