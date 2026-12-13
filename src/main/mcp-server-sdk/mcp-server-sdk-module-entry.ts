/**
 * The emitted MCP server SDK module (mcp-server-sdk-module-file.ts): what the server code reads from
 * `@modelcontextprotocol/server` and `@modelcontextprotocol/node` at run time, and nothing else, so
 * the file holds only what they reach. Its exports are `MCP_SERVER_SDK_EXPORTS`. Outside a built
 * app, such as in a test, mcp-server-sdk.ts imports this module itself.
 */
export {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  McpServer,
  originValidationResponse,
  validateHostHeader,
  validateOriginHeader,
} from '@modelcontextprotocol/server'
export { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio'
export { toNodeHandler } from '@modelcontextprotocol/node'
