import type * as McpClientSdk from '@modelcontextprotocol/client'
import { isObjectValue } from '@shared/utils/object-shape'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../../../utils/main-lazy-module-file'
import { MCP_CLIENT_SDK_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import { LEGACY_SSE_TRANSPORT_EXPORT } from './mcp-client-sdk-module-file'
import { platformPath } from '../../../platform/platform-services'

/**
 * What OpenWaggle reads of the client SDK: its message parser by name, and its legacy SSE
 * transport with `Reflect.get` (legacy-sse-client-transport.ts), as that export is deprecated.
 */
export type McpClientSdkModule = Pick<typeof McpClientSdk, 'parseJSONRPCMessage'>

/** The file is built from the package's own entry; this checks the two exports OpenWaggle reads. */
function isMcpClientSdkModule(value: unknown): value is McpClientSdkModule {
  return (
    isObjectValue(value) &&
    'parseJSONRPCMessage' in value &&
    typeof value.parseJSONRPCMessage === 'function' &&
    typeof Reflect.get(value, LEGACY_SSE_TRANSPORT_EXPORT) === 'function'
  )
}

/**
 * Loads the emitted MCP client SDK module from beside the main bundle, writing its compile cache
 * entry after the load (main-lazy-module-file.ts), and returns the SDK.
 */
export function loadMcpClientSdkModule(
  file: string = platformPath().join(__dirname, MCP_CLIENT_SDK_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(
    file,
    { name: 'MCP client SDK module', is: isMcpClientSdkModule },
    runtime,
  )
}
