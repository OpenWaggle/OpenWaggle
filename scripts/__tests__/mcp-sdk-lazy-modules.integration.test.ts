import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { Client, InMemoryTransport, parseJSONRPCMessage } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadMcpClientSdkModule } from '../../src/main/adapters/mcp/sdk/mcp-client-sdk-module'
import { MCP_CLIENT_SDK_MODULE_FILE_NAME } from '../../src/main/adapters/mcp/sdk/mcp-client-sdk-module-file'
import { loadMcpServerSdkModule } from '../../src/main/mcp-server-sdk/mcp-server-sdk-module'
import { MCP_SERVER_SDK_MODULE_FILE_NAME } from '../../src/main/mcp-server-sdk/mcp-server-sdk-module-file'
import { buildMainLazyModules } from '../vite/main-lazy-modules'
import { MCP_SDK_LAZY_MODULES } from '../vite/mcp-sdk-lazy-modules'

/**
 * The MCP SDK files as the main build emits them (scripts/vite/mcp-sdk-lazy-modules.ts), loaded by
 * their loaders. Built inside the checkout, as beside the main bundle.
 */
let outDir = ''

const NODE = {
  requireFile: createRequire(import.meta.url),
  flushCompileCache: () => undefined,
  defer: () => undefined,
}

beforeAll(async () => {
  await mkdir(path.resolve('.tmp'), { recursive: true })
  outDir = await mkdtemp(path.resolve('.tmp', 'mcp-sdk-lazy-modules-'))
  await buildMainLazyModules(MCP_SDK_LAZY_MODULES, outDir, {})
}, 120_000)

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true })
})

function thrownBy(parse: (value: unknown) => unknown, value: unknown) {
  try {
    parse(value)
  } catch (error) {
    if (!(error instanceof Error)) throw new Error(`parse threw ${String(error)}`, { cause: error })
    return { type: error.constructor.name, name: error.name, message: error.message }
  }
  throw new Error(`parse accepted ${JSON.stringify(value)}`)
}

describe("the client SDK file's message parser", () => {
  const parser = () =>
    loadMcpClientSdkModule(path.join(outDir, MCP_CLIENT_SDK_MODULE_FILE_NAME), NODE)
      .parseJSONRPCMessage

  it.each([
    ['a request', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { cursor: 'c' } }],
    ['a notification', { jsonrpc: '2.0', method: 'notifications/initialized' }],
    ['a result', { jsonrpc: '2.0', id: 'a', result: { tools: [] } }],
    ['an error', { jsonrpc: '2.0', id: 2, error: { code: -32_601, message: 'Method not found' } }],
  ])('reads %s as the package parser does', (_kind, message) => {
    expect(parser()(message)).toEqual(parseJSONRPCMessage(message))
  })

  it.each([
    ['params that are not an object', { jsonrpc: '2.0', id: 1, method: 'x', params: 'p' }],
    ['another JSON-RPC version', { jsonrpc: '1.0', id: 1, method: 'x' }],
    ['no method, result or error', { jsonrpc: '2.0', id: 1 }],
    ['text', 'tools/list'],
    ['null', null],
  ])('refuses %s with the error the package parser throws', (_kind, value) => {
    expect(thrownBy(parser(), value)).toEqual(thrownBy(parseJSONRPCMessage, value))
  })
})

describe('the server SDK file', () => {
  it("serves initialize and tools/list to the package's client", async () => {
    const { McpServer, serveStdio } = loadMcpServerSdkModule(
      path.join(outDir, MCP_SERVER_SDK_MODULE_FILE_NAME),
      NODE,
    )
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const handle = serveStdio(
      () => {
        const server = new McpServer({ name: 'lazy-module', version: '1.0.0' })
        server.registerTool('ping', { description: 'Answers pong' }, () => ({
          content: [{ type: 'text', text: 'pong' }],
        }))
        return server
      },
      { legacy: 'serve', transport: serverTransport },
    )
    const client = new Client({ name: 'lazy-module-test', version: '1.0.0' })
    try {
      await client.connect(clientTransport)
      const { tools } = await client.listTools()

      expect(client.getServerVersion()).toMatchObject({ name: 'lazy-module' })
      expect(tools.map((tool) => tool.name)).toEqual(['ping'])
    } finally {
      await client.close()
      await handle.close()
    }
  })
})
