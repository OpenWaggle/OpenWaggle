import { lazyModule } from '../../../utils/lazy-module'
import { loadMcpClientSdkModule, type McpClientSdkModule } from './mcp-client-sdk-module'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * The MCP client SDK, for the legacy SSE and WebSocket transports, which load it when they start,
 * before their first message. A built app keeps it in a file of its own beside the main bundle, so
 * no process reads or compiles it at startup (mcp-client-sdk-module-file.ts); the build sets
 * `__OW_MAIN_LAZY_MODULES__` and so drops the import below, and with it the SDK, from the main
 * bundle. Anything else that runs this source, such as a test, imports the package.
 */
export const loadMcpClientSdk = lazyModule<McpClientSdkModule>(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('@modelcontextprotocol/client')
    : loadMcpClientSdkModule(),
)
