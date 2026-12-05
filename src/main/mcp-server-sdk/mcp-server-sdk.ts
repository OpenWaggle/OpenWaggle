import { lazyModule } from '../utils/lazy-module'
import { loadMcpServerSdkModule } from './mcp-server-sdk-module'

declare const __OW_MAIN_LAZY_MODULES__: boolean | undefined

/**
 * The MCP server SDK, for `openwaggle mcp serve` once it starts serving. A built app keeps it in a
 * file of its own beside the main bundle, so no process reads or compiles it at startup
 * (mcp-server-sdk-module-file.ts); the build sets `__OW_MAIN_LAZY_MODULES__` and so drops the import
 * below, and with it the SDK, from the main bundle. Anything else that runs this source, such as a
 * test, imports the module the file is built from.
 */
export const loadMcpServerSdk = lazyModule(async () =>
  typeof __OW_MAIN_LAZY_MODULES__ === 'undefined'
    ? import('./mcp-server-sdk-module-entry')
    : loadMcpServerSdkModule(),
)
