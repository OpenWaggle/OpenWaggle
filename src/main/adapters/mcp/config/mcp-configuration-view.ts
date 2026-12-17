import type {
  McpConfigFileView,
  McpConfigurationView,
  McpConfiguredServerView,
} from '@shared/types/mcp-configuration'
import {
  isOpenWaggleMcpConfigFile,
  type McpMergedServer,
  mergeMcpConfigLayers,
} from '../../../domain/mcp/config/mcp-config-merge'
import type { McpConfigurationScopeInput } from '../../../ports/mcp-configuration-service'
import {
  type McpConfigFileReader,
  type McpConfigFileRoots,
  mcpConfigFileLocations,
  readMcpConfigLayers,
} from './mcp-config-files'
import { duplicateMcpServerErrors } from './mcp-duplicate-servers'

function hasAuthorizationHeader(headers: object | undefined) {
  return Object.keys(headers ?? {}).some((header) => header.toLowerCase() === 'authorization')
}

/** The vault secrets the server's `env` or `headers` name. */
function vaultSecretsOf(config: McpMergedServer['config']) {
  const values = Object.values(('url' in config ? config.headers : config.env) ?? {})
  const names = new Set(
    values.flatMap((value) => (typeof value === 'string' ? [] : [value.secret])),
  )
  return [...names].sort()
}

/** A file that cannot be read (a link to a missing file, no permission) is still there. */
async function fileExists(reader: McpConfigFileReader, filePath: string) {
  try {
    return (await reader.readText(filePath)) !== undefined
  } catch {
    return true
  }
}

function serverView(server: McpMergedServer) {
  const { config } = server
  const isUrl = 'url' in config
  const vaultSecrets = vaultSecretsOf(config)
  const view: McpConfiguredServerView = {
    name: server.name,
    transport: server.transport,
    target: isUrl ? config.url : [config.command, ...(config.args ?? [])].join(' '),
    ...(config.description ? { description: config.description } : {}),
    source: server.source,
    scope: server.scope,
    ...(server.override ? { override: server.override } : {}),
    ...(server.offByOverride ? { offByOverride: true } : {}),
    enabled: config.enabled !== false,
    exposure: config.exposure ?? 'codemode',
    toolExposure: config.toolExposure ?? {},
    usesOAuth: isUrl && !config.auth && !hasAuthorizationHeader(config.headers),
    ...(vaultSecrets.length > 0 ? { vaultSecrets } : {}),
  }
  return view
}

/** Settings' view of the MCP files a scope reads: each file, each server, and what is wrong. */
export async function buildMcpConfigurationView(
  roots: McpConfigFileRoots,
  reader: McpConfigFileReader,
  input: McpConfigurationScopeInput,
) {
  const locations = await mcpConfigFileLocations(roots)
  const [layers, files, duplicates] = await Promise.all([
    readMcpConfigLayers(locations, reader),
    Promise.all(
      locations.map(async (file) => {
        const fileView: McpConfigFileView = {
          fileId: file.fileId,
          path: file.path,
          scope: file.scope,
          exists: await fileExists(reader, file.path),
          openWaggleOwned: isOpenWaggleMcpConfigFile(file.fileId),
        }
        return fileView
      }),
    ),
    duplicateMcpServerErrors(locations, reader),
  ])
  const merged = mergeMcpConfigLayers(layers)
  const view: McpConfigurationView = {
    projectPath: input.projectPath,
    files,
    servers: merged.servers.map(serverView),
    errors: [...merged.errors, ...duplicates],
    ...(merged.warnings ? { warnings: merged.warnings } : {}),
    ...(merged.orphanedOverrides ? { orphanedOverrides: merged.orphanedOverrides } : {}),
  }
  return view
}
