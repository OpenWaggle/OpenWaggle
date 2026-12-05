/**
 * The MCP protocol schemas' place in a built app. The legacy SSE and WebSocket transports check
 * every JSON-RPC message they carry with the MCP SDK's message schema, which needs zod and the
 * protocol package `@modelcontextprotocol/core` (about 130 KiB), and no other transport does. The
 * main build keeps them out of the main bundle, which the desktop app, the Session Host and every
 * CLI command read and compile at startup, and emits the protocol package's own entry, with zod,
 * to this file beside it (scripts/vite/mcp-sdk-lazy-modules.ts). It is required when a legacy
 * connection starts, before its first message (mcp-json-rpc-parser.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const MCP_PROTOCOL_MODULE_FILE_NAME = 'mcp-protocol-module.js'
