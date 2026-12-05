import path from 'node:path'
import { MCP_SERVER_SDK_MODULE_FILE_NAME } from '../../src/main/mcp-server-sdk/mcp-server-sdk-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The MCP SDKs, as main lazy modules (`MainLazyModule` in main-lazy-modules.ts, which checks them
 * where `MAIN_LAZY_MODULES` lists them). Only OpenWaggle's own code imports them, so the code that
 * needs one calls a typed loader, which requires the file in a built app and imports the module it
 * is built from anywhere else (`__OW_MCP_SDK_MODULES__`, `MCP_SDK_LAZY_MODULE_DEFINE`).
 */

/**
 * The server SDK `openwaggle mcp serve` serves with (src/main/mcp-server-sdk/), with the HTTP
 * adapter its loopback server uses and what it brings. No other process loads it.
 */
export const MCP_SERVER_SDK_LAZY_MODULE: MainLazyModule = {
  entry: path.resolve('src/main/mcp-server-sdk/mcp-server-sdk-module-entry.ts'),
  fileName: MCP_SERVER_SDK_MODULE_FILE_NAME,
  external: [],
  owns: ['@modelcontextprotocol/server', '@modelcontextprotocol/node', '@hono/node-server', 'hono'],
}

export const MCP_SDK_LAZY_MODULES: readonly MainLazyModule[] = [MCP_SERVER_SDK_LAZY_MODULE]

/** The `define` that tells the main bundle's source the MCP SDK modules are files beside it. */
export const MCP_SDK_LAZY_MODULE_DEFINE = { __OW_MCP_SDK_MODULES__: 'true' }
