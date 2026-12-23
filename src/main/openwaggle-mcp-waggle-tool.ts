import { PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION } from '@shared/constants/parallel-waggle'
import { WAGGLE_MCP_TOOL_NAME } from '@shared/constants/hive'
import {
  parallelWaggleOperationBaseCapabilities,
  parallelWaggleOperationCapabilities,
} from '@shared/domain/parallel-waggle-operation-capabilities'
import {
  parallelWaggleArchiveCommandSchema,
  parallelWaggleFuseCommandSchema,
  parallelWaggleKeepCommandSchema,
  parallelWaggleListCommandSchema,
  parallelWaggleReadCommandSchema,
  parallelWaggleRenameCommandSchema,
  parallelWaggleRetryCommandSchema,
  parallelWaggleRunCommandSchema,
  parallelWaggleWaitCommandSchema,
} from '@shared/schemas/parallel-waggle-operations'
import type { ParallelWaggleOperationCommand } from '@shared/types/parallel-waggle-operations'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { Schema } from 'effect'
import { standardSchemaWithJson } from './effect-standard-schema'
import {
  assertSuccessfulMcpSessionResult,
  mcpLocalRefusal,
  mcpThrownRefusal,
} from './openwaggle-mcp-refusal-message'
import type { OpenWaggleMcpServeOptions, OpenWaggleMcpServer } from './openwaggle-mcp-server-policy'
import type { McpSessionHostExecutor } from './openwaggle-mcp-session-tool-v2'
import { assertProjectAllowed } from './openwaggle-mcp-workspace-policy'

const OPERATION_SCHEMAS = [
  parallelWaggleRunCommandSchema,
  parallelWaggleWaitCommandSchema,
  parallelWaggleReadCommandSchema,
  parallelWaggleFuseCommandSchema,
  parallelWaggleKeepCommandSchema,
  parallelWaggleListCommandSchema,
  parallelWaggleArchiveCommandSchema,
  parallelWaggleRenameCommandSchema,
  parallelWaggleRetryCommandSchema,
] as const

function operationGranted(
  operation: ParallelWaggleOperationCommand['operation'],
  options: Pick<OpenWaggleMcpServeOptions, 'grants'>,
) {
  return parallelWaggleOperationBaseCapabilities(operation).every((capability) =>
    options.grants.has(capability),
  )
}

/** The operations an `mcp serve` process advertises: only those its `--grant` values allow. */
export function advertisedWaggleOperations(options: Pick<OpenWaggleMcpServeOptions, 'grants'>) {
  return OPERATION_SCHEMAS.filter((schema) =>
    operationGranted(schema.fields.operation.literal, options),
  )
}

function toolResult(value: unknown) {
  const structuredContent =
    typeof value === 'object' && value !== null && !Array.isArray(value) ? value : { value }
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
    structuredContent,
  }
}

async function scopedCommand(
  options: Pick<OpenWaggleMcpServeOptions, 'workspaceRoots' | 'sessionIds' | 'grants'>,
  command: ParallelWaggleOperationCommand,
) {
  for (const capability of parallelWaggleOperationCapabilities(command)) {
    if (!options.grants.has(capability)) {
      throw mcpLocalRefusal(
        'capability_denied',
        `This MCP server was started without --grant ${capability}, which ${command.operation} needs. Restart it with --grant ${capability} after reviewing the authority you grant.`,
      )
    }
  }
  if (command.operation !== 'run' || command.projectPath === undefined) return command
  if (options.workspaceRoots.length === 0) {
    throw mcpLocalRefusal(
      'target_scope_denied',
      'Starting a Parallel Waggle requires an explicit MCP workspace grant.',
    )
  }
  return { ...command, projectPath: await assertProjectAllowed(options, command.projectPath) }
}

/**
 * Registers `openwaggle_waggle` (v1.1, ADR 0106): the Parallel Waggle operations as one MCP tool.
 * It returns at once. `run` starts the group and answers with its id; a client polls `read` or
 * bounds its wait with `wait`. A server without the grants of launching a
 * Session (`sessions:create`, `sessions:start`) offers no tool, and one with them offers the operations
 * its other grants allow.
 */
export function registerOpenWaggleWaggleTool(
  server: OpenWaggleMcpServer,
  options: OpenWaggleMcpServeOptions,
  execute: McpSessionHostExecutor,
) {
  const advertised = advertisedWaggleOperations(options)
  // Authorized like launching a Session: a server that may not start one offers no Parallel Waggle.
  if (!operationGranted('run', options)) return
  const accepted = standardSchemaWithJson(Schema.Union(advertised))
  server.registerTool(
    WAGGLE_MCP_TOOL_NAME,
    {
      title: 'OpenWaggle Parallel Waggle',
      description: `Parallel Waggle: send one message to several models at once, each in its own Session, then compare, fuse or keep one. Each operation is the openwaggle waggle CLI command of the same name (${advertised.map((schema) => schema.fields.operation.literal).join(', ')}). run takes models ([{ model: "provider/model", attempts? }]) or a lineup (name or id); with neither it uses the default lineup, and fails when there is none. run with fromSession asks other models about a message of that Session. run returns at once with the group id; poll read, or call wait with timeoutMs. Attempts are ordinary root Sessions that keep running after the call.`,
      inputSchema: accepted,
    },
    async (input) => {
      const command = await scopedCommand(options, input)
      const payload = {
        contract: 'parallel-waggle-v1',
        request: {
          contractVersion: PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION,
          requestId: globalThis.crypto.randomUUID(),
          command,
        },
      } satisfies LocalSessionCommandPayload
      const result = await execute(payload).catch((error: unknown) => {
        throw mcpThrownRefusal(error)
      })
      assertSuccessfulMcpSessionResult(result)
      if (result.contract !== 'parallel-waggle-v1') {
        throw new Error('The Session Host answered with another contract.')
      }
      return toolResult(result.response)
    },
  )
}
