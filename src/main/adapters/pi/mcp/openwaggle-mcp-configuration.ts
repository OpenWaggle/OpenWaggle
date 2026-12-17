import { homeDirectory } from '../../platform/platform-info'
import { Layer } from 'effect'
import { isMcpHostDraining } from '../../../mcp-host-draining'
import {
  McpConfigurationService,
  type McpConfigurationServiceShape,
} from '../../../ports/mcp-configuration-service'
import { McpImportService } from '../../../ports/mcp-import-service'
import { createFilesystemMcpConfigurationService } from '../../mcp/config/filesystem-mcp-configuration-service'
import { loadMcpRuntimeConfig } from '../../mcp/config/mcp-runtime-config'
import { type McpWriteScope, mcpUpdateRefusal } from '../../mcp/config/mcp-write-refusal'
import {
  migrateBeforeEachCall,
  withRuntimeConfigErrors,
} from '../../mcp/config/migrating-mcp-configuration-service'
import { checkMcpVaultSecret } from '../../mcp/encrypted-mcp-secret-vault-service'
import { createFilesystemMcpImportService } from '../../mcp/filesystem-mcp-import-service'
import { migrateBeforeImports } from '../../mcp/migrating-mcp-import-service'
import { pendingKeptProjects, pendingMcpFileMigration } from '../../mcp/migration/migration-health'
import { getPiAgentDir } from '../pi-provider-catalog'
import {
  durableMcpProjectPaths,
  lastMcpMigrationLockTimeout,
  migrateOpenWaggleMcpFilesOnce,
} from './openwaggle-mcp-migration'

let service: McpConfigurationServiceShape | undefined

/** Writes wait while the scope's OpenWaggle file could not be migrated yet. */
const pendingMigration = (projectPath: string | null, scope: McpWriteScope) =>
  pendingMcpFileMigration(homeDirectory(), projectPath, scope)
const keptPending = () => pendingKeptProjects(homeDirectory())

/**
 * The refusal of Pi's `/mcp` changes in a Run of `projectPath`, as Settings refuses them, over
 * where the files lead when the Run's extensions load (`mcpUpdateRefusal`). A refused global
 * change migrates the failing kept projects again in the background.
 */
export function openWaggleMcpUpdateRefusal(projectPath: string | null) {
  return mcpUpdateRefusal(
    { homeDir: homeDirectory(), piAgentDir: getPiAgentDir(), projectPath },
    { migrate: migrateOpenWaggleMcpFilesOnce, pendingKeptProjects: keptPending },
  )
}

/**
 * The Host's one MCP configuration service, so a change saved by Pi's `/mcp` inside a Run and one
 * saved from Settings reach the same listeners. Its view checks that vault secrets exist without
 * decrypting them (`checkMcpVaultSecret`).
 */
export function getOpenWaggleMcpConfigurationService() {
  service ??= withRuntimeConfigErrors(
    migrateBeforeEachCall(
      createFilesystemMcpConfigurationService({
        homeDir: homeDirectory(),
        piAgentDir: getPiAgentDir(),
        // Not managed worktrees: their files are the user's checkout.
        knownProjectPaths: durableMcpProjectPaths,
      }),
      migrateOpenWaggleMcpFilesOnce,
      {
        skipReadsWhile: isMcpHostDraining,
        pendingMigration,
        pendingKeptProjects: keptPending,
        lockTimeouts: lastMcpMigrationLockTimeout,
      },
    ),
    async (projectPath) => {
      const config = await loadMcpRuntimeConfig({
        roots: { homeDir: homeDirectory(), piAgentDir: getPiAgentDir(), projectPath },
        resolveSecret: checkMcpVaultSecret,
      })
      // Settings shows a missing secret on the server's row ("Needs secret X") instead.
      return {
        errors: config.loaded.errors,
        missingSecretErrors: [...config.missingSecrets.values()],
        missingSecretServers: [...config.missingSecrets.keys()],
      }
    },
  )
  return service
}

/** The importer for the Host, with Pi's agent directory where `PI_CODING_AGENT_DIR` puts it. */
export const OpenWaggleMcpImportServiceLive = Layer.sync(McpImportService, () =>
  McpImportService.of(
    migrateBeforeImports(
      createFilesystemMcpImportService({ homeDir: homeDirectory(), piAgentDir: getPiAgentDir() }),
      migrateOpenWaggleMcpFilesOnce,
      {
        skipReadsWhile: isMcpHostDraining,
        pendingMigration,
        pendingKeptProjects: keptPending,
        lockTimeouts: lastMcpMigrationLockTimeout,
      },
    ),
  ),
)

export const OpenWaggleMcpConfigurationServiceLive = Layer.sync(McpConfigurationService, () =>
  getOpenWaggleMcpConfigurationService(),
)
