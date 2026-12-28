import { isObjectValue } from '@shared/utils/object-shape'
import {
  type MainLazyModuleFileRuntime,
  NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
  requireMainLazyModuleFile,
} from '../utils/main-lazy-module-file'
import type * as McpServerSdkEntry from './mcp-server-sdk-module-entry'
import { MCP_SERVER_SDK_MODULE_FILE_NAME } from '../utils/main-lazy-module-file-names'
import { MCP_SERVER_SDK_EXPORTS } from './mcp-server-sdk-module-file'
import { platformPath } from '../platform/platform-services'

/** What the emitted file exports: the SDK functions and classes the server code reads. */
export type McpServerSdk = typeof McpServerSdkEntry

function isMcpServerSdkModule(value: unknown): value is McpServerSdk {
  return (
    isObjectValue(value) &&
    MCP_SERVER_SDK_EXPORTS.every((name) => typeof Reflect.get(value, name) === 'function')
  )
}

/**
 * Loads the emitted MCP server SDK module from beside the main bundle, writing its compile cache
 * entry after the load (main-lazy-module-file.ts), and returns the SDK functions it exports.
 */
export function loadMcpServerSdkModule(
  file: string = platformPath().join(__dirname, MCP_SERVER_SDK_MODULE_FILE_NAME),
  runtime: MainLazyModuleFileRuntime = NODE_MAIN_LAZY_MODULE_FILE_RUNTIME,
) {
  return requireMainLazyModuleFile(
    file,
    { name: 'MCP server SDK module', is: isMcpServerSdkModule },
    runtime,
  )
}
