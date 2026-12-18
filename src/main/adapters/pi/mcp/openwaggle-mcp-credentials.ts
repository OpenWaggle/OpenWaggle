import { platformPath } from '../../../platform/platform-services'
import { createLogger } from '../../../logger'
import {
  mcpBuildStateDirectory,
  sharedMcpStateDirectory,
} from '../../mcp/credentials/mcp-build-state-paths'
import { writeMigratedOAuthState } from '../../mcp/credentials/mcp-migrated-oauth-state'
import { importMcpOAuthLayer } from '../../mcp/credentials/mcp-oauth-layer-import'
import { HOST_SEALED_FILE_NAMES } from '../../secrets/host-sealed-files'
import { liveHostSecretSealing } from '../../secrets/host-secret-sealing'
import {
  createMcpOAuthStateBackend,
  type McpOAuthStateBackendOptions,
} from '../../mcp/credentials/mcp-oauth-state-backend'
import type { OwnLayer } from '../../mcp/credentials/mcp-oauth-store-file'
import { getPiAgentDir } from '../pi-provider-catalog'
import { OpenWaggleMcpCredentialStore } from './openwaggle-mcp-credential-store'

const logger = createLogger('mcp-credentials')

let credentials: OpenWaggleMcpCredentialStore | undefined
let backend: ReturnType<typeof createMcpOAuthStateBackend> | undefined

function piAuthPath() {
  return platformPath().join(getPiAgentDir(), 'mcp-auth.json')
}

function storePath() {
  return platformPath().join(mcpBuildStateDirectory(), HOST_SEALED_FILE_NAMES.mcpOAuthStates)
}

/**
 * The OAuth state store every Pi MCP extension in the Host shares: OpenWaggle's encrypted store
 * first, Pi's `mcp-auth.json` read as a fallback and never written. It is sealed with the Session
 * Host's key (ADR 0090); the desktop app moves the keychain-sealed store's sign-ins into it, the
 * shared one's included (`keychain-secret-move.ts`), so it takes nothing over itself.
 */
function backendOptions() {
  const options: McpOAuthStateBackendOptions = {
    piAuthPath: piAuthPath(),
    storePath: storePath(),
    encryption: liveHostSecretSealing.mcpOAuth,
    onWarning: (message, context) => logger.warn(message, context),
  }
  return options
}

function getBackend() {
  backend ??= createMcpOAuthStateBackend(backendOptions())
  return backend
}

/**
 * Adds the sign-ins the desktop app moved from the keychain-sealed store (ADR 0090); with
 * `replaceUnchangedSince`, they replace the Host's for the same keys unless the Host signed them in
 * or out after that time (`importMcpOAuthLayer`).
 */
export function importOpenWaggleMcpOAuthLayer(layer: OwnLayer, replaceUnchangedSince?: number) {
  return importMcpOAuthLayer(backendOptions(), layer, replaceUnchangedSince)
}

export function getOpenWaggleMcpCredentials() {
  credentials ??= new OpenWaggleMcpCredentialStore(getBackend(), {
    lockDir: platformPath().join(mcpBuildStateDirectory(), 'locks'),
    watchedFiles: [storePath(), piAuthPath()],
    onError: (message, error) => logger.warn(message, { error: String(error) }),
  })
  return credentials
}

/**
 * Stores one server's state under Pi's key, for the migration of pre-ADR-0051 sign-ins. False,
 * writing nothing, when the key already has a sign-in (OpenWaggle's or Pi's CLI's). Throws when
 * it could only be kept in memory, so the migration tries again.
 */
export function writeOpenWaggleMcpOAuthState(key: string, state: unknown) {
  return writeMigratedOAuthState(getBackend(), key, state)
}

/** Where server log notifications are appended; OpenWaggle keeps its own file. */
export function openWaggleMcpLogPath() {
  return platformPath().join(sharedMcpStateDirectory(), 'mcp.log')
}
