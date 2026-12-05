import type { JSONRPCMessage } from '@modelcontextprotocol/client'
import { lazyModule } from '../../../utils/lazy-module'
import { loadMcpProtocolModule } from './mcp-protocol-module'

declare const __OW_MCP_SDK_MODULES__: boolean | undefined

/** The SDK's `parseJSONRPCMessage`: checks a decoded value is a JSON-RPC message, or throws. */
export type JsonRpcMessageParser = (value: unknown) => JSONRPCMessage

/**
 * The MCP SDK's JSON-RPC message parser, for the legacy SSE and WebSocket transports, which load it
 * when they start, before their first message. A built app parses with the schema the SDK's own
 * `parseJSONRPCMessage` parses with, from the protocol package in a file of its own beside the main
 * bundle (mcp-protocol-module-file.ts), so no process reads or compiles it at startup; the build
 * sets `__OW_MCP_SDK_MODULES__` and so drops the import below, and with it the SDK, from the main
 * bundle. Anything else that runs this source, such as a test, imports the SDK's parser.
 */
export const loadJsonRpcMessageParser = lazyModule(async () => {
  if (typeof __OW_MCP_SDK_MODULES__ === 'undefined') {
    const { parseJSONRPCMessage } = await import('@modelcontextprotocol/client')
    return parseJSONRPCMessage
  }
  const { JSONRPCMessageSchema } = loadMcpProtocolModule()
  // The SDK's `parseJSONRPCMessage(value)` is `JSONRPCMessageSchema.parse(value)`.
  const parseJSONRPCMessage: JsonRpcMessageParser = (value) => JSONRPCMessageSchema.parse(value)
  return parseJSONRPCMessage
})
