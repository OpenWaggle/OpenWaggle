import { platformPath } from '../../../platform/platform-services'
import { secureStorage } from '../../../desktop-shell/secure-storage'
import { createLogger } from '../../../logger'
import {
  mcpBuildStateDirectory,
  sharedMcpStateDirectory,
} from '../../mcp/credentials/mcp-build-state-paths'
import { writeMigratedOAuthState } from '../../mcp/credentials/mcp-migrated-oauth-state'
import { createMcpOAuthStateBackend } from '../../mcp/credentials/mcp-oauth-state-backend'
import { getPiAgentDir } from '../pi-provider-catalog'
import { OpenWaggleMcpCredentialStore } from './openwaggle-mcp-credential-store'

const logger = createLogger('mcp-credentials')

const OAUTH_STORE_FILE_NAME = 'oauth-states.json'

let credentials: OpenWaggleMcpCredentialStore | undefined
let backend: ReturnType<typeof createMcpOAuthStateBackend> | undefined

function piAuthPath() {
  return platformPath().join(getPiAgentDir(), 'mcp-auth.json')
}

function storePath() {
  return platformPath().join(mcpBuildStateDirectory(), OAUTH_STORE_FILE_NAME)
}

/**
 * The OAuth state store every Pi MCP extension in the Host shares: OpenWaggle's encrypted store
 * first, Pi's `mcp-auth.json` read as a fallback and never written.
 */
function getBackend() {
  backend ??= createMcpOAuthStateBackend({
    piAuthPath: piAuthPath(),
    storePath: storePath(),
    legacyStorePath: platformPath().join(sharedMcpStateDirectory(), OAUTH_STORE_FILE_NAME),
    encryption: secureStorage,
    onWarning: (message, context) => logger.warn(message, context),
  })
  return backend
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
