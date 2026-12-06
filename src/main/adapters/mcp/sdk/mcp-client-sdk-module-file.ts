/**
 * The MCP client SDK's place in a built app. OpenWaggle reads two things from
 * `@modelcontextprotocol/client`, both for its legacy transports: `parseJSONRPCMessage`, which the
 * SSE and WebSocket ones check each message with, and the SSE transport itself. Pi's own transports
 * carry every other MCP connection. The main build keeps the SDK and what it brings (zod, jose,
 * eventsource, the protocol package, its JSON Schema validator; about 580 KiB) out of the main
 * bundle, which the desktop app, the Session Host and every CLI command read and compile at
 * startup, and emits the package's own entry to this file beside it
 * (scripts/vite/mcp-sdk-lazy-modules.ts). It is required when a legacy connection starts, before
 * its first message (mcp-client-sdk.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const MCP_CLIENT_SDK_MODULE_FILE_NAME = 'mcp-client-sdk-module.js'

/**
 * The SDK marks this export deprecated and OpenWaggle keeps it on purpose, so it is looked up by
 * its export name instead of bound as a symbol (`typescript/no-deprecated` would refuse that).
 */
export const LEGACY_SSE_TRANSPORT_EXPORT = 'SSEClientTransport'
