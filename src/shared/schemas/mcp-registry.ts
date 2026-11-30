import { Schema, SchemaCheck } from '@shared/schema'
import { MCP_EXPOSURE_VALUES } from '@shared/types/mcp-configuration'
import { MCP_REGISTRY_PACKAGE_TYPES } from '@shared/types/mcp-registry'

/** Inputs of the MCP Registry search, lookup, and install operations, decoded at the Host. */

const MAX_PATH_LENGTH = 4096
const MAX_NAME_LENGTH = 256
const MAX_QUERY_LENGTH = 200
const MAX_URL_LENGTH = 2048
const MAX_RESULT_LIMIT = 100

const nonEmpty = (maxLength: number) =>
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(maxLength)),
  )

const registryUrl = Schema.optionalKey(nonEmpty(MAX_URL_LENGTH))
const registryName = nonEmpty(MAX_NAME_LENGTH)
const version = Schema.optionalKey(nonEmpty(MAX_NAME_LENGTH))

export const mcpRegistrySearchRequestSchema = Schema.Struct({
  query: Schema.String.pipe(Schema.check(SchemaCheck.maxLength(MAX_QUERY_LENGTH))),
  limit: Schema.optionalKey(
    Schema.Number.pipe(
      Schema.check(SchemaCheck.int()),
      Schema.check(SchemaCheck.between(1, MAX_RESULT_LIMIT)),
    ),
  ),
  /** Another registry with the same API; HTTPS, or an explicit loopback URL. */
  registryUrl,
})

export const mcpRegistryServerRequestSchema = Schema.Struct({
  registryName,
  /** Exact version; the latest when omitted. */
  version,
  registryUrl,
})

export const mcpRegistryInstallRequestSchema = Schema.Struct({
  /** The OpenWaggle project root; null changes only the global files. */
  projectPath: Schema.NullOr(nonEmpty(MAX_PATH_LENGTH)),
  registryName,
  version,
  registryUrl,
  scope: Schema.Literals(['global', 'project']),
  /** Defaults to the hosted URL when there is one, else the first supported package. */
  method: Schema.optionalKey(Schema.Literals(['remote', ...MCP_REGISTRY_PACKAGE_TYPES])),
  /** Defaults to the server's `suggestedName`. */
  serverName: Schema.optionalKey(nonEmpty(MAX_NAME_LENGTH)),
  exposure: Schema.optionalKey(Schema.Literals(MCP_EXPOSURE_VALUES)),
})
