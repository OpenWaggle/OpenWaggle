import { workingFolderRoots } from './mcp-working-folder-roots'
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { errorCode } from '@shared/utils/node-error'
import { homeDirectory } from '../../platform/platform-info'
import { createMcpAuthProvider } from '@earendil-works/pi-coding-agent'
import { safeDecodeUnknown } from '@shared/schema'
import { mcpConfigValueSchema } from '@shared/schemas/mcp'
import type { McpJsonValue } from '@shared/types/mcp'
import { allInOrder } from '@shared/utils/all-in-order'
import { isRecord } from '@shared/utils/validation'
import { Effect } from 'effect'
import { mcpShellEnvironmentReady } from '../../../mcp-shell-environment'
import type {
  McpAppRuntimeServiceShape,
  McpAppServerInput,
} from '../../../ports/mcp-app-runtime-service'
import { readSessionMcpServerAllowlist } from '../../../store/session-details/session-mcp-server-allowlist'
import { isSessionMcpEnabled } from '../../../store/session-mcp-switch'
import { resolveDeferredMcpSecrets } from '../../mcp/config/mcp-deferred-secrets'
import { loadMcpRuntimeConfig } from '../../mcp/config/mcp-runtime-config'
import {
  deferredMcpVaultSecret,
  mcpVaultSecretStamps,
  resolveMcpVaultSecret,
} from '../../mcp/encrypted-mcp-secret-vault-service'
import {
  type McpConnectionPool,
  mcpConnectionFingerprint,
  mcpServerIdentity,
} from '../../mcp/pool/mcp-connection-pool-api'
import { getPiAgentDir } from '../pi-provider-catalog'
import {
  legacyAppServerMatches,
  type McpAppServerRequest,
  withLegacyAppServer,
} from './legacy-mcp-app-server'
import { resolveLegacyMcpServerAllowlist } from './legacy-mcp-server-allowlist'
import { assertAppMayCall } from './mcp-app-tool-guards'
import { hardenedMcpAuthProvider } from './mcp-hardened-auth-provider'
import { getOpenWaggleMcpCredentials } from './openwaggle-mcp-credentials'
import { migrateOpenWaggleMcpSignInsOnce } from './openwaggle-mcp-migration'
import {
  mcpConnectionConfig,
  mcpOAuthSettings,
  mcpOAuthUrl,
  withShellResolvedClientSecrets,
} from './pi-mcp-server-oauth'
import { openPiMcpUpstream } from './pi-mcp-upstream'
import { mcpToolCallResultFields } from './mcp-tool-list-schema'

/** How long an App's request may take, like Pi's own MCP request timeout. */
export const MCP_APP_REQUEST_TIMEOUT_MS = 60_000

/** JSON-RPC "method not found": a server without resources or prompts. */
const METHOD_NOT_FOUND = -32601

/**
 * The Session's connection to the App's server, opened with its current configuration if closed.
 * A cold connection is made exactly like a Run's (the Session's working path for `cwd` and roots,
 * Pi's OAuth settings, the server identity), so the Run that comes next reuses it.
 */
/** What a Run of the Session may use: its MCP switch and its Agent definition's server list. */
async function assertSessionMayUse(input: McpAppServerInput) {
  if (!(await isSessionMcpEnabled(input.sessionId))) {
    throw new Error('MCP is turned off for this Session.')
  }
  const allowlist = await resolveLegacyMcpServerAllowlist(
    await readSessionMcpServerAllowlist(input.sessionId),
  )
  if (allowlist && !allowlist.includes(input.serverName)) {
    throw new Error(
      `This Session's Agent definition does not use the MCP server "${input.serverName}".`,
    )
  }
}

async function appConnection(pool: McpConnectionPool, input: McpAppServerRequest) {
  await assertSessionMayUse(input)
  await Promise.all([
    mcpShellEnvironmentReady(),
    migrateOpenWaggleMcpSignInsOnce(input.projectPath),
  ])
  const config = await loadMcpRuntimeConfig({
    roots: {
      homeDir: homeDirectory(),
      piAgentDir: getPiAgentDir(),
      projectPath: input.projectPath,
    },
    // No keychain while loading: the App's server reads its secrets when it connects.
    resolveSecret: deferredMcpVaultSecret,
    secretStamp: mcpVaultSecretStamps(),
    // Only the App's server: other servers' vault secrets are not decrypted for it.
    serverAllowlist: [input.serverName],
  })
  // The entry exactly as a Run gives it to Pi, so both make the same connection.
  const entry = withShellResolvedClientSecrets(config.loaded).servers.find(
    (server) => server.name === input.serverName,
  )
  const unavailable = config.unavailable.get(input.serverName)
  if (!entry && unavailable) {
    throw new Error(`The MCP server "${input.serverName}" cannot be used: ${unavailable}`)
  }
  if (!entry) {
    throw new Error(`The MCP server "${input.serverName}" this App belongs to was removed.`)
  }
  const identity = mcpServerIdentity(entry.name, entry.config)
  if (identity !== input.serverIdentity && !legacyAppServerMatches(input, identity)) {
    throw new Error(
      `The MCP server "${input.serverName}" was changed since this App opened, so the App stays closed. Run its tool again to open it with the server's current setup.`,
    )
  }
  // Before the warm connection: a server turned off is not used, however recently it was.
  if (entry.config.enabled === false) {
    throw new Error(`The MCP server "${input.serverName}" is turned off.`)
  }
  // Read after the awaits: a Run may have opened or closed the connection meanwhile.
  const warm = pool.connection(input.sessionId, input.serverName)
  if (warm) return { connection: warm, entry }
  const transport = config.transports.get(entry.name) ?? ('url' in entry.config ? 'http' : 'stdio')
  const cwd = input.workingPath ?? input.projectPath ?? homeDirectory()
  const url = mcpOAuthUrl(entry)
  const authProvider = hardenedMcpAuthProvider(
    entry,
    url
      ? createMcpAuthProvider({
          serverUrl: url,
          store: getOpenWaggleMcpCredentials().forServer(entry.name, url),
          settings: () => mcpOAuthSettings(entry),
          onChallenge: () => {},
        })
      : undefined,
  )
  const connection = pool.connectionFor(input.sessionId, {
    name: entry.name,
    // Named as a Run names it (vault values by their stamp), so a later Run reuses it.
    fingerprint: mcpConnectionFingerprint({
      config: mcpConnectionConfig(config.connectionConfigs, entry),
      transport,
      cwd,
    }),
    identity,
    projectPath: input.projectPath,
    open: async () =>
      openPiMcpUpstream({
        entry: {
          ...entry,
          config: await resolveDeferredMcpSecrets(entry.config, resolveMcpVaultSecret),
        },
        transport,
        cwd,
        authProvider,
      }),
    roots: () => workingFolderRoots(cwd),
  })
  return { connection, entry }
}

type AppConnection = Awaited<ReturnType<typeof appConnection>>['connection']

/** One request of an App over the Session's connection, bounded in time. */
async function requestOver(
  pool: McpConnectionPool,
  connection: AppConnection,
  input: McpAppServerInput,
  method: string,
  params: unknown,
) {
  // App use between Runs keeps the Session's connections from closing as idle.
  pool.noteActivity(input.sessionId)
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), MCP_APP_REQUEST_TIMEOUT_MS)
  try {
    return await connection.request(method, params, { signal: abort.signal })
  } catch (error) {
    if (abort.signal.aborted) {
      throw new Error(`The MCP server "${input.serverName}" did not answer ${method} in time.`, {
        cause: error,
      })
    }
    throw error
  } finally {
    clearTimeout(timer)
    pool.noteActivity(input.sessionId)
  }
}

async function appRequest(
  pool: McpConnectionPool,
  input: McpAppServerInput,
  method: string,
  params: unknown,
) {
  const { connection } = await appConnection(pool, input)
  return requestOver(pool, connection, input, method, params)
}

function json(value: unknown) {
  const decoded = safeDecodeUnknown(mcpConfigValueSchema, value ?? null)
  if (!decoded.success) throw new Error('The MCP server returned a result OpenWaggle cannot read.')
  return decoded.data
}

// explicit undefined: an MCP SDK resource read result is an in-process object
const resourceReadSchema = Schema.Struct({ contents: Schema.optional(Schema.Unknown) })

function resourceReadFields(result: object) {
  return decodeUnknownOrThrow(resourceReadSchema, result)
}

async function readResource(
  pool: McpConnectionPool,
  input: McpAppServerInput & { readonly uri: string },
) {
  if (!input.uri.startsWith('ui://')) throw new Error('MCP Apps may only read ui:// resources.')
  const result = await appRequest(pool, input, 'resources/read', { uri: input.uri })
  return json(isRecord(result) ? resourceReadFields(result).contents : [])
}

/** A list the server may not offer at all; a server without the method lists nothing. */
async function optionalList(
  pool: McpConnectionPool,
  connection: AppConnection,
  input: McpAppServerInput,
  method: string,
  key: string,
) {
  try {
    const result = await requestOver(pool, connection, input, method, {})
    return json(isRecord(result) ? (result[key] ?? []) : [])
  } catch (error) {
    if (errorCode(error) === METHOD_NOT_FOUND) return json([])
    throw error
  }
}

async function listCatalog(pool: McpConnectionPool, input: McpAppServerInput) {
  // Both lists go over one connection, resolved once, as concurrent requests. A failure reports
  // the resources list's error first, as listing them one after the other did.
  const { connection } = await appConnection(pool, input)
  const [resources, prompts] = await allInOrder([
    optionalList(pool, connection, input, 'resources/list', 'resources'),
    optionalList(pool, connection, input, 'prompts/list', 'prompts'),
  ])
  return { resources, prompts }
}

async function callTool(
  pool: McpConnectionPool,
  input: McpAppServerInput & {
    readonly toolName: string
    readonly arguments: Readonly<Record<string, McpJsonValue>>
  },
) {
  const opened = await appConnection(pool, input)
  await assertAppMayCall(opened.entry.config, input, (params) =>
    requestOver(pool, opened.connection, input, 'tools/list', params),
  )
  const result = await requestOver(pool, opened.connection, input, 'tools/call', {
    name: input.toolName,
    arguments: input.arguments,
  })
  const value = mcpToolCallResultFields(result)
  return {
    content: json(value.content ?? []),
    ...(value.structuredContent === undefined
      ? {}
      : { structuredContent: json(value.structuredContent) }),
    isError: value.isError === true,
  }
}

function attempt<A>(operation: () => Promise<A>) {
  return Effect.tryPromise({
    try: operation,
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })
}

/** MCP Apps over the given pool, which holds the Session's warm connections. */
export function createPiMcpAppRuntimeService(pool: McpConnectionPool) {
  return {
    readResource: (input) =>
      attempt(async () => readResource(pool, await withLegacyAppServer(input))),
    listCatalog: (input) =>
      attempt(async () => listCatalog(pool, await withLegacyAppServer(input))),
    callTool: (input) => attempt(async () => callTool(pool, await withLegacyAppServer(input))),
  } satisfies McpAppRuntimeServiceShape
}
