import * as Effect from 'effect/Effect'
import { createLogger } from '../../../logger'
import type { AgentKernelRunInput } from '../../../ports/agent-kernel-service'
import { isSessionMcpEnabled } from '../../../store/session-mcp-switch'
import type { McpConnectionPool } from '../../mcp/pool/mcp-connection-pool-api'
import { getOpenWaggleMcpConfigurationService } from './openwaggle-mcp-configuration'
import { createOpenWaggleMcpExtensions } from './openwaggle-mcp-extensions'
import { migrateOpenWaggleMcpFilesOnce } from './openwaggle-mcp-migration'

const logger = createLogger('pi-agent-kernel-run')

/**
 * Pi's MCP extension for this Run. A configuration that cannot be prepared is logged and the Run
 * goes ahead without MCP, rather than failing the user's message.
 */
export function prepareRunMcpExtensions(
  input: AgentKernelRunInput,
  projectPath: string,
  pool: McpConnectionPool,
) {
  return Effect.tryPromise(async () => {
    // The migration carries an old MCP-off Session switch over, so it runs before the switch is read.
    await migrateOpenWaggleMcpFilesOnce(projectPath)
    return createOpenWaggleMcpExtensions({
      pool,
      sessionId: input.session.id,
      projectPath,
      sessionMcpEnabled: await isSessionMcpEnabled(input.session.id),
      onConfigChanged: (filePath) => getOpenWaggleMcpConfigurationService().changed(filePath),
      ...(input.mcpServerAllowlist ? { serverAllowlist: input.mcpServerAllowlist } : {}),
    })
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logger.error('MCP could not be prepared for the Run', {
          sessionId: input.session.id,
          error: error.message,
        })
        return []
      }),
    ),
  )
}
