import { realpathSync } from 'node:fs'
import path from 'node:path'
import { MCP_CLIENT_SDK_MODULE_FILE_NAME } from '../../src/main/adapters/mcp/sdk/mcp-client-sdk-module-file'
import { MCP_SERVER_SDK_MODULE_FILE_NAME } from '../../src/main/mcp-server-sdk/mcp-server-sdk-module-file'
import type { MainLazyModule } from './main-lazy-modules'

/**
 * The MCP SDKs, as main lazy modules (`MainLazyModule` in main-lazy-modules.ts, which checks them
 * where `MAIN_LAZY_MODULES` lists them). Only OpenWaggle's own code imports them, so the code that
 * needs one calls a typed loader, which requires the file in a built app and imports the module it
 * is built from anywhere else (`__OW_MCP_SDK_MODULES__`, `MCP_SDK_LAZY_MODULE_DEFINE`).
 *
 * Two files, as two kinds of process need them: the server SDK `openwaggle mcp serve` only, the
 * client SDK a Session with a legacy SSE or WebSocket MCP server only. Each holds its own zod and
 * protocol package: no process loads both files.
 */

const clientDirectory = path.dirname(
  realpathSync(path.resolve('node_modules/@modelcontextprotocol/client/package.json')),
)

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

/**
 * The client SDK (src/main/adapters/mcp/sdk/mcp-client-sdk-module-file.ts), for the legacy SSE and
 * WebSocket transports, with what it brings. It is built from the package's own entry: OpenWaggle
 * reads the SSE transport by name, as an entry that named it would name a deprecated class.
 */
export const MCP_CLIENT_SDK_LAZY_MODULE: MainLazyModule = {
  // Its entry for an ESM import: OpenWaggle's imports of the package are ESM.
  entry: path.join(clientDirectory, 'dist', 'index.mjs'),
  fileName: MCP_CLIENT_SDK_MODULE_FILE_NAME,
  external: [],
  // cross-spawn, which the client imports too, comes with Pi as well.
  owns: [
    '@modelcontextprotocol/client',
    '@modelcontextprotocol/core',
    'zod',
    'jose',
    'eventsource',
    'eventsource-parser',
    'pkce-challenge',
  ],
}

export const MCP_SDK_LAZY_MODULES: readonly MainLazyModule[] = [
  MCP_SERVER_SDK_LAZY_MODULE,
  MCP_CLIENT_SDK_LAZY_MODULE,
]

/** The `define` that tells the main bundle's source the MCP SDK modules are files beside it. */
export const MCP_SDK_LAZY_MODULE_DEFINE = { __OW_MCP_SDK_MODULES__: 'true' }
