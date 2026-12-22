/**
 * The `ws` package's place in a built app. Only the legacy MCP WebSocket transport
 * (websocket-transport.ts) and Effect's Node HTTP server (http-server-module.ts, for
 * `openwaggle mcp serve`) use `ws`. The main build keeps it out of the main bundle, which the
 * desktop app, the Session Host and every CLI command read and compile at startup, and emits it to
 * this file beside it (scripts/vite/ws-lazy-module.ts). Both callers load it on first use (ws.ts).
 *
 * The build scripts import this module, so it imports nothing.
 */
export const WS_MODULE_FILE_NAME = 'ws-module.js'
