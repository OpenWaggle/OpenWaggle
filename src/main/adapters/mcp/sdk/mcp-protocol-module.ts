import path from 'node:path'
import type { JSONRPCMessage } from '@modelcontextprotocol/client'
import { isObjectValue } from '@shared/utils/object-shape'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { MCP_PROTOCOL_MODULE_FILE_NAME } from './mcp-protocol-module-file'

/**
 * What OpenWaggle reads from the emitted protocol module: the schema the SDK's own
 * `parseJSONRPCMessage` parses with, which the client package imports from the protocol package.
 */
export interface McpProtocolModule {
  readonly JSONRPCMessageSchema: { readonly parse: (value: unknown) => JSONRPCMessage }
}

function isMcpProtocolModule(value: unknown): value is McpProtocolModule {
  if (!isObjectValue(value) || !('JSONRPCMessageSchema' in value)) return false
  const schema = value.JSONRPCMessageSchema
  return isObjectValue(schema) && 'parse' in schema && typeof schema.parse === 'function'
}

/**
 * Loads the emitted MCP protocol module from beside the main bundle, writing its compile cache
 * entry after the load (main-lazy-module-file.ts), and returns the message schema it exports.
 */
export function loadMcpProtocolModule(
  file: string = path.join(__dirname, MCP_PROTOCOL_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(
    file,
    { name: 'MCP protocol module', is: isMcpProtocolModule },
    runtime,
  )
}
