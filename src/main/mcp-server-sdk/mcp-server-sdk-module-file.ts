/**
 * The MCP server SDK's place in a built app. `openwaggle mcp serve` serves OpenWaggle's MCP server
 * with `@modelcontextprotocol/server`, `@modelcontextprotocol/node` and what they bring (zod, their
 * own JSON Schema validator and protocol code, about 500 KiB), which no other process needs. The
 * main build keeps them out of the main bundle, which the desktop app, the Session Host and every
 * CLI command read and compile at startup, and emits them to this file beside it
 * (scripts/vite/mcp-sdk-lazy-modules.ts). The server requires it when it starts serving
 * (mcp-server-sdk.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const MCP_SERVER_SDK_MODULE_FILE_NAME = 'mcp-server-sdk-module.js'

/**
 * What the server code reads from the SDK at run time, all functions or classes: the emitted file
 * exports exactly these (mcp-server-sdk-module-entry.ts), and its loader checks each one.
 */
export const MCP_SERVER_SDK_EXPORTS = [
  'McpServer',
  'StdioServerTransport',
  'serveStdio',
  'createMcpHandler',
  'hostHeaderValidationResponse',
  'localhostAllowedHostnames',
  'localhostAllowedOrigins',
  'originValidationResponse',
  'validateHostHeader',
  'validateOriginHeader',
  'toNodeHandler',
] as const
