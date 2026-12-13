import type { McpServerFactory, Transport } from '@modelcontextprotocol/server'
import { loadMcpServerSdk } from './mcp-server-sdk/mcp-server-sdk'

/**
 * Serve one capability factory to both current MCP clients and supported
 * pre-2026 clients. Centralising this option prevents an upstream default
 * change from silently dropping legacy interoperability.
 */
export async function serveDualEraMcpStdio(
  factory: McpServerFactory,
  options: {
    readonly transport?: Transport
    readonly onerror?: (error: Error) => void
    readonly maxSubscriptions?: number
  } = {},
) {
  const { serveStdio } = await loadMcpServerSdk()
  return serveStdio(factory, {
    legacy: 'serve',
    ...(options.transport ? { transport: options.transport } : {}),
    ...(options.onerror ? { onerror: options.onerror } : {}),
    ...(options.maxSubscriptions === undefined
      ? {}
      : { maxSubscriptions: options.maxSubscriptions }),
  })
}
