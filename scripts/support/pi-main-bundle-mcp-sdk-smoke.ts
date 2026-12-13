/**
 * The MCP SDKs inside a bundle built with OpenWaggle's main configuration. The main build keeps
 * them in two files beside the main bundle (scripts/vite/mcp-sdk-lazy-modules.ts): the server SDK,
 * which `openwaggle mcp serve` loads when it starts serving, and the client SDK, which a legacy SSE
 * or WebSocket MCP connection loads when it starts. Only a bundle shows that its loaders find them
 * and read what they need, so this shows neither file loaded before its first use, parses a valid
 * and an invalid JSON-RPC message through the legacy transport adapter and compares both with the
 * SDK package's own `parseJSONRPCMessage`, sends a request to a legacy SSE server and to a legacy
 * WebSocket server on loopback and reads each reply (pi-main-bundle-legacy-sse-smoke.ts,
 * pi-main-bundle-legacy-websocket-smoke.ts), and serves `initialize` and `tools/list` through the
 * bundle's OpenWaggle MCP server over an in-process transport.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type {
  JSONRPCMessage,
  JSONRPCRequest,
  MessageExtraInfo,
  Transport,
} from '@modelcontextprotocol/server'
import { uncheckedFields } from '../../src/shared/utils/object-shape'
import { McpSdkTransportAdapter } from '../../src/main/adapters/mcp/pool/mcp-sdk-transport-adapter'
import type { JsonRpcRequest } from '../../src/main/adapters/mcp/pool/mcp-wire'
import { MCP_CLIENT_SDK_MODULE_FILE_NAME } from '../../src/main/adapters/mcp/sdk/mcp-client-sdk-module-file'
import { MCP_SERVER_SDK_MODULE_FILE_NAME } from '../../src/main/mcp-server-sdk/mcp-server-sdk-module-file'
import { serveDualEraMcpStdio } from '../../src/main/mcp-server-stdio'
import { createOpenWaggleMcpServer } from '../../src/main/openwaggle-mcp-server'
import { checkBundledLegacySse } from './pi-main-bundle-legacy-sse-smoke'
import { checkBundledLegacyWebSocket } from './pi-main-bundle-legacy-websocket-smoke'
import type { OpenWaggleMcpServeGrant } from '../../src/main/openwaggle-mcp-server-policy'

const REPLY_TIMEOUT_MS = 10_000
const VALID_MESSAGE: JsonRpcRequest = {
  jsonrpc: '2.0',
  id: 7,
  method: 'tools/call',
  params: { name: 'echo' },
}
/** The SDK's request shape takes only an object as params. */
const INVALID_MESSAGE: JsonRpcRequest = {
  jsonrpc: '2.0',
  id: 8,
  method: 'tools/call',
  params: 'not an object',
}

function smokeFailure(message: string) {
  return new Error(`Pi main bundle smoke: ${message}`)
}

/** Which of the MCP SDK files this process has required from beside the bundle. */
function loadedSdkFiles(bundleDirectory: string) {
  const files = [MCP_SERVER_SDK_MODULE_FILE_NAME, MCP_CLIENT_SDK_MODULE_FILE_NAME]
  const loaded = Object.keys(createRequire(path.join(bundleDirectory, 'index.js')).cache).map(
    (file) => path.basename(file),
  )
  return files.filter((file) => loaded.includes(file))
}

function expectLoaded(bundleDirectory: string, expected: readonly string[], when: string) {
  const loaded = loadedSdkFiles(bundleDirectory)
  if (loaded.join() !== expected.join()) {
    throw smokeFailure(`${when}, the loaded MCP SDK files were [${loaded.join(', ')}]`)
  }
}

/** The SDK transport under the adapter: what the adapter parsed and sent. */
class RecordingSdkTransport implements Transport {
  readonly sent: JSONRPCMessage[] = []
  onclose?: () => void
  onerror?: (error: Error) => void
  onmessage?: (message: JSONRPCMessage, extra?: MessageExtraInfo) => void

  async start() {}

  async send(message: JSONRPCMessage) {
    this.sent.push(message)
  }

  async close() {
    this.onclose?.()
  }
}

function caught(run: () => unknown) {
  try {
    run()
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
  throw smokeFailure(`parsing ${JSON.stringify(INVALID_MESSAGE)} did not throw`)
}

/** The bundle's legacy transport adapter parses as the SDK package's own parser does. */
async function checkParser(bundleDirectory: string) {
  const sdkTransport = new RecordingSdkTransport()
  const adapter = new McpSdkTransportAdapter(sdkTransport)
  expectLoaded(bundleDirectory, [], 'before a legacy transport started')
  await adapter.start()
  expectLoaded(bundleDirectory, [MCP_CLIENT_SDK_MODULE_FILE_NAME], 'once one started')
  await adapter.send(VALID_MESSAGE)
  const bundleError = caught(() => adapter.send(INVALID_MESSAGE))
  const { parseJSONRPCMessage } = await import('@modelcontextprotocol/client')
  const expected = JSON.stringify(parseJSONRPCMessage(VALID_MESSAGE))
  if (JSON.stringify(sdkTransport.sent) !== `[${expected}]`) {
    throw smokeFailure(`the adapter sent ${JSON.stringify(sdkTransport.sent)}, not [${expected}]`)
  }
  const packageError = caught(() => parseJSONRPCMessage(INVALID_MESSAGE))
  const kind = (error: Error) => `${error.constructor.name}/${error.name}: ${error.message}`
  if (kind(bundleError) !== kind(packageError)) {
    throw smokeFailure(`the adapter threw ${kind(bundleError)}, the SDK ${kind(packageError)}`)
  }
  await adapter.close()
  return `parsed ${expected} and refused an invalid message with ${bundleError.name}`
}

/** A client on the far side of an in-process transport, as the SDK's stdio serving drives it. */
class InProcessClientTransport implements Transport {
  onclose?: () => void
  onerror?: (error: Error) => void
  onmessage?: (message: JSONRPCMessage, extra?: MessageExtraInfo) => void
  private readonly replies = new Map<string | number, (reply: JSONRPCMessage) => void>()

  async start() {}

  async send(message: JSONRPCMessage) {
    if ('id' in message && !('method' in message) && message.id !== undefined) {
      this.replies.get(message.id)?.(message)
    }
  }

  async close() {
    this.onclose?.()
  }

  request(request: JSONRPCRequest) {
    return new Promise<JSONRPCMessage>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(smokeFailure(`the MCP server did not answer ${request.method}`)),
        REPLY_TIMEOUT_MS,
      )
      this.replies.set(request.id, (reply) => {
        clearTimeout(timeout)
        resolve(reply)
      })
      this.onmessage?.(request)
    })
  }

  notify(method: string) {
    this.onmessage?.({ jsonrpc: '2.0', method })
  }
}

function resultOf(reply: JSONRPCMessage) {
  if (!('result' in reply)) throw smokeFailure(`the MCP server answered ${JSON.stringify(reply)}`)
  return reply.result
}

/** `initialize` and `tools/list` through the bundle's OpenWaggle MCP server. */
async function checkServer(bundleDirectory: string) {
  const userDataRoot = await mkdtemp(path.join(tmpdir(), 'openwaggle-mcp-sdk-smoke-'))
  const client = new InProcessClientTransport()
  try {
    expectLoaded(bundleDirectory, [MCP_CLIENT_SDK_MODULE_FILE_NAME], 'before the server started')
    const handle = await serveDualEraMcpStdio(
      () =>
        createOpenWaggleMcpServer({
          transport: 'stdio',
          grants: new Set<OpenWaggleMcpServeGrant>(['sessions:discover']),
          workspaceRoots: [userDataRoot],
          sessionIds: new Set(),
          identity: {
            kind: 'owner',
            label: 'bundle-smoke',
            authorizationCeiling: 'ask-for-approval',
          },
          userDataRoot,
          version: 'bundle-smoke',
        }),
      { transport: client },
    )
    try {
      const initialized = uncheckedFields<{ serverInfo: unknown }>(
        resultOf(
          await client.request({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-11-25',
              capabilities: {},
              clientInfo: { name: 'bundle-smoke', version: '1.0.0' },
            },
          }),
        ),
      )
      if (uncheckedFields<{ name: unknown }>(initialized.serverInfo).name !== 'OpenWaggle') {
        throw smokeFailure(`initialize named the server ${JSON.stringify(initialized.serverInfo)}`)
      }
      client.notify('notifications/initialized')
      const listed = uncheckedFields<{ tools: unknown }>(
        resultOf(await client.request({ jsonrpc: '2.0', id: 2, method: 'tools/list' })),
      )
      const tools: unknown[] = Array.isArray(listed.tools) ? listed.tools : []
      const names = tools.map((tool) => uncheckedFields<{ name: unknown }>(tool).name)
      if (names.join() !== 'openwaggle_hive') {
        throw smokeFailure(`tools/list listed ${JSON.stringify(names)}`)
      }
      expectLoaded(
        bundleDirectory,
        [MCP_SERVER_SDK_MODULE_FILE_NAME, MCP_CLIENT_SDK_MODULE_FILE_NAME],
        'once the server served',
      )
      return `served initialize and tools/list (${names.join(', ')})`
    } finally {
      await handle.close()
    }
  } finally {
    await rm(userDataRoot, { recursive: true, force: true })
  }
}

export async function checkBundledMcpSdks(bundleDirectory: string) {
  const parser = await checkParser(bundleDirectory)
  const sse = await checkBundledLegacySse()
  const webSocket = await checkBundledLegacyWebSocket()
  const server = await checkServer(bundleDirectory)
  return `${parser}, ${sse} and ${webSocket} through ${MCP_CLIENT_SDK_MODULE_FILE_NAME}, ${server} through ${MCP_SERVER_SDK_MODULE_FILE_NAME}`
}
