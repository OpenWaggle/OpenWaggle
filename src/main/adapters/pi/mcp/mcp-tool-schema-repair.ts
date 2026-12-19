/**
 * Repairs MCP tool input schemas that some providers reject.
 *
 * Pi's MCP extension registers a server's `inputSchema` as the tool's parameters and only forces
 * an object root, so a root `anyOf`/`oneOf`/`$ref` reaches the provider unchanged: Bedrock and
 * OpenAI refuse the whole request, and OpenAI-completions providers send empty arguments. The
 * transport layer rewrites each `tools/list` result before Pi's client reads it, using the same
 * repair as OpenWaggle's own tools. The server still validates the arguments it receives.
 *
 * First, a property with a `default` is dropped from `required` at every level
 * (`mcp-tool-schema-defaults.ts`): Pi validates arguments against the listed schema and never
 * fills in defaults, so a call that left such a property out was refused (#586).
 */
import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { lenientOptional } from '@shared/schemas/lenient'
import { isRecord } from '@shared/utils/validation'
import { createLogger } from '../../../logger'
import { providerToolParameters } from '../provider-tool-parameter-schema'
import { withDefaultedPropertiesOptional } from './mcp-tool-schema-defaults'

const logger = createLogger('mcp-tool-schema')

/** The fields of an MCP `Tool` and a `tools/list` result this repair reads; others pass through. */
// explicit undefined: MCP SDK tools and `tools/list` results are in-process objects
const toolFieldsSchema = Schema.Struct({
  name: lenientOptional(Schema.String),
  inputSchema: Schema.optional(Schema.Unknown),
})
const toolListFieldsSchema = Schema.Struct({ tools: Schema.optional(Schema.Unknown) })

function repairTool(serverName: string, tool: unknown) {
  if (!isRecord(tool)) return tool
  const fields = decodeUnknownOrThrow(toolFieldsSchema, tool)
  const optional = withDefaultedPropertiesOptional(fields.inputSchema)
  const provider = providerToolParameters(optional.schema)
  const repairs = [...optional.repairs, ...provider.repairs]
  if (repairs.length === 0) return tool
  logger.debug('Repaired an MCP tool input schema', {
    server: serverName,
    tool: fields.name,
    repairs,
  })
  const { schema } = provider
  return { ...tool, inputSchema: schema }
}

/** A `tools/list` result whose tools have provider-safe input schemas; other results unchanged. */
export function repairMcpToolListResult(serverName: string, method: string, result: unknown) {
  if (method !== 'tools/list' || !isRecord(result)) return result
  const { tools } = decodeUnknownOrThrow(toolListFieldsSchema, result)
  if (!Array.isArray(tools)) return result
  return { ...result, tools: tools.map((tool: unknown) => repairTool(serverName, tool)) }
}
