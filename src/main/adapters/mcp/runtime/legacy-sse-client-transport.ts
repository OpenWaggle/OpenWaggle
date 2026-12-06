import type { Transport } from '@modelcontextprotocol/client'
import { loadMcpClientSdk } from '../sdk/mcp-client-sdk'
import { LEGACY_SSE_TRANSPORT_EXPORT } from '../sdk/mcp-client-sdk-module-file'

type LegacySseConstructor = new (url: URL, options: object) => Transport

function isLegacySseConstructor(value: unknown): value is LegacySseConstructor {
  return typeof value === 'function'
}

/**
 * Loads the SDK's deliberately retained SSE transport without binding the rest
 * of the runtime to a deprecated symbol. SSE remains part of OpenWaggle's
 * explicit compatibility contract for pre-Streamable-HTTP MCP servers.
 */
export async function createLegacySseClientTransport(url: URL, options: object) {
  const clientModule = await loadMcpClientSdk()
  const transportConstructor: unknown = Reflect.get(clientModule, LEGACY_SSE_TRANSPORT_EXPORT)
  if (!isLegacySseConstructor(transportConstructor)) {
    throw new Error(
      'The installed MCP SDK does not provide its legacy SSE compatibility transport.',
    )
  }
  return new transportConstructor(url, options)
}
