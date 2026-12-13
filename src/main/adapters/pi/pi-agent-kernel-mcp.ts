import * as Effect from 'effect/Effect'
import { createLogger } from '../../logger'
import type { AgentKernelRunInput } from '../../ports/agent-kernel-service'
import { isSessionMcpEnabled } from '../../store/session-mcp-switch'
import type { McpConnectionPool } from '../mcp/pool/mcp-connection-pool-api'
import { resolveLegacyMcpServerAllowlist } from './mcp/legacy-mcp-server-allowlist'
import { getOpenWaggleMcpConfigurationService } from './mcp/openwaggle-mcp-configuration'
import { createOpenWaggleMcpExtensions } from './mcp/openwaggle-mcp-extensions'
import { migrateOpenWaggleMcpFilesOnce } from './mcp/openwaggle-mcp-migration'

// How a Run prepares MCP: its server allowlist and Pi's MCP extension (`pi-agent-kernel-run.ts`).
// The logger keeps the Run's name, so these lines read as they did before the split.
const logger = createLogger('pi-agent-kernel-run')

/**
 * Pi's MCP extension for this Run. A configuration that cannot be prepared is logged and the Run
 * goes ahead without MCP, rather than failing the user's message.
 */
export function prepareMcpExtensions(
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

/**
 * The Run's input with old MCP instance IDs in its server allowlist replaced by server names. The
 * migration records those names, so it runs first; the allowlist is kept as is when it fails.
 */
export function withLegacyMcpServerNames(input: AgentKernelRunInput, projectPath: string) {
  if (!input.mcpServerAllowlist?.length) return Effect.succeed(input)
  return Effect.tryPromise(async () => {
    await migrateOpenWaggleMcpFilesOnce(projectPath)
    const mcpServerAllowlist = await resolveLegacyMcpServerAllowlist(input.mcpServerAllowlist)
    return { ...input, ...(mcpServerAllowlist ? { mcpServerAllowlist } : {}) }
  }).pipe(Effect.orElseSucceed(() => input))
}
