import { platformPath } from '../../../platform/platform-services'
import type { McpServerEntry } from '@earendil-works/pi-coding-agent'
import type { McpTransportKind } from '../../../domain/mcp/config/mcp-server-config'
import { realLocation } from '../../mcp/config/mcp-config-files'
import { mcpBuildStateDirectory } from '../../mcp/credentials/mcp-build-state-paths'
import {
  fileBackedMcpToolCatalogStore,
  loadMcpConnectionCatalog,
  type McpConnectionCatalog,
  type McpToolCatalogStore,
  mcpToolCatalogKey,
} from '../../mcp/pool/mcp-connection-catalog'
import { mcpConnectionFingerprint, mcpServerIdentity } from '../../mcp/pool/mcp-server-identity'
import { mcpAppToolNamesOf } from './mcp-app-registry'
import { mcpConnectionConfig } from './pi-mcp-server-oauth'

/** The Host's MCP tool catalogs, next to its other MCP state (D1.3). */
export const hostMcpToolCatalogStore: McpToolCatalogStore = fileBackedMcpToolCatalogStore(() =>
  platformPath().join(mcpBuildStateDirectory(), 'tool-catalogs'),
)

/** Where a server's catalog is kept: the same key from the configuration and from a lease. */
export function mcpToolCatalogKeyOf(input: {
  readonly entry: McpServerEntry
  readonly config: {
    readonly transports: ReadonlyMap<string, McpTransportKind>
    readonly connectionConfigs?: ReadonlyMap<string, McpServerEntry['config']>
  }
  readonly projectPath: string | null
}) {
  const { entry, config } = input
  return mcpToolCatalogKey({
    identity: mcpServerIdentity(entry.name, entry.config),
    connectionFingerprint: mcpConnectionFingerprint({
      config: mcpConnectionConfig(config.connectionConfigs, entry),
      transport: config.transports.get(entry.name) ?? ('url' in entry.config ? 'http' : 'stdio'),
      // Every worktree and folder of the project shares the catalog.
      cwd: '',
    }),
    projectPath: input.projectPath,
  })
}

/**
 * Forgets a server's catalog, so the next Session starts the server and records what it offers
 * now: after Check connection (which may have picked up a new version, and whose own handshake,
 * without OpenWaggle's client capabilities, cannot stand in for a Session's), and after signing in
 * or out (review R5 P2-5). The project is matched however it is spelled, as Sessions and Settings
 * may spell it differently.
 */
export async function forgetMcpToolCatalog(
  input: Parameters<typeof mcpToolCatalogKeyOf>[0],
  store: McpToolCatalogStore = hostMcpToolCatalogStore,
) {
  const projects = new Set([
    input.projectPath,
    input.projectPath === null ? null : await realLocation(input.projectPath),
  ])
  await Promise.all(
    [...projects].map((projectPath) =>
      store.forget(mcpToolCatalogKeyOf({ ...input, projectPath })),
    ),
  )
}

/** Stored catalogs read ahead, for Pi's synchronous `loadConfig` (`readMcpToolCatalogs`). */
export interface McpToolCatalogsRead {
  readonly get: (key: string) => McpConnectionCatalog | undefined
}

/**
 * The stored catalogs of `keys`, read once when a Run's MCP extension loads: Pi asks for its
 * configuration synchronously. Another key (a server a Pi extension registered) is read on its
 * first lookup, which finds nothing yet; a later one finds what was stored then.
 */
export async function readMcpToolCatalogs(
  keys: Iterable<string>,
  store: McpToolCatalogStore = hostMcpToolCatalogStore,
) {
  const catalogs = new Map<string, McpConnectionCatalog>()
  const reading = new Set<string>()
  const read = (key: string) => {
    reading.add(key)
    return loadMcpConnectionCatalog(store, key).then((catalog) => {
      catalogs.set(key, catalog)
    })
  }
  await Promise.all([...new Set(keys)].map(read))
  const lookup: McpToolCatalogsRead = {
    get: (key) => {
      const catalog = catalogs.get(key)
      if (!catalog && !reading.has(key)) void read(key)
      return catalog
    },
  }
  return lookup
}

/** The first line of the server instructions its last handshake gave. */
function cachedInstructionsLine(catalogs: McpToolCatalogsRead, key: string) {
  const initialize = catalogs.get(key)?.servedInitialize
  if (typeof initialize !== 'object' || initialize === null || !('instructions' in initialize)) {
    return undefined
  }
  const { instructions } = initialize
  if (typeof instructions !== 'string') return undefined
  return instructions.trim().split('\n', 1)[0]?.trim() || undefined
}

/**
 * Servers without a configured description get the first line of their cached instructions as
 * one, so Pi's `<mcp_servers>` section reads the same before and after they connect (C9).
 */
export function withCachedMcpDescriptions<
  T extends { readonly servers: readonly McpServerEntry[] },
>(loaded: T, keyOf: (entry: McpServerEntry) => string, catalogs: McpToolCatalogsRead) {
  const servers = loaded.servers.map((entry) => {
    if (entry.config.description?.trim()) return entry
    const description = cachedInstructionsLine(catalogs, keyOf(entry))
    return description ? { ...entry, config: { ...entry.config, description } } : entry
  })
  return { ...loaded, servers }
}

/**
 * The MCP App tools a server's cached catalog lists, or undefined without a fresh catalog: what
 * a Session knows of a server before it lists its tools in this Host process.
 */
export function cachedMcpAppToolNames(key: string, catalogs: McpToolCatalogsRead) {
  const catalog = catalogs.get(key)
  if (!catalog?.canServe) return undefined
  return catalog.servedToolPages().flatMap(mcpAppToolNamesOf)
}
