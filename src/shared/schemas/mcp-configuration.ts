import { Schema, SchemaCheck } from '@shared/schema'
import { MCP_CONFIG_FILE_ID_VALUES, MCP_EXPOSURE_VALUES } from '@shared/types/mcp-configuration'
import {
  MCP_IMPORT_SOURCE_IDS,
  type McpAddServerRequest,
  type McpConfigurationScopeRequest,
  type McpImportApplyRequest,
  type McpImportPreviewRequest,
  type McpInstallCatalogServerRequest,
  type McpRemoveServerRequest,
  type McpServerNameRequest,
  type McpSessionRequest,
  type McpSetServerEnabledRequest,
  type McpSetServerExposureRequest,
  type McpSetSessionEnabledRequest,
} from '@shared/types/mcp-configuration-operations'
import { mcpConfigValueSchema } from './mcp'

/**
 * Inputs of the Settings > MCP and `openwaggle mcp` operations. A Pi entry is decoded as a JSON
 * record, never as a Struct: a Struct drops undeclared keys, and Pi entries carry fields
 * (`oauth`, `timeout`, `cwd`, …) that OpenWaggle does not list. The adapter validates the entry
 * the way Pi does.
 */

const MAX_PATH_LENGTH = 4096
const MAX_NAME_LENGTH = 256
const MAX_FINGERPRINTS = 500

const nonEmpty = (maxLength: number) =>
  Schema.String.pipe(
    Schema.check(SchemaCheck.minLength(1)),
    Schema.check(SchemaCheck.maxLength(maxLength)),
  )

const projectPath = Schema.NullOr(nonEmpty(MAX_PATH_LENGTH))
const serverName = nonEmpty(MAX_NAME_LENGTH)
const exposure = Schema.Literals(MCP_EXPOSURE_VALUES)
const destination = Schema.Literals(MCP_CONFIG_FILE_ID_VALUES)
const scope = Schema.Literals(['global', 'project'])
const importSource = Schema.Literals(MCP_IMPORT_SOURCE_IDS)

export const mcpConfigurationScopeRequestSchema: Schema.Codec<McpConfigurationScopeRequest> =
  Schema.Struct({ projectPath })

export const mcpServerNameRequestSchema: Schema.Codec<McpServerNameRequest> = Schema.Struct({
  projectPath,
  name: serverName,
})

export const mcpRemoveServerRequestSchema: Schema.Codec<McpRemoveServerRequest> = Schema.Struct({
  projectPath,
  name: serverName,
  orphanedOverride: Schema.optionalKey(Schema.Struct({ fileId: destination })),
})

export const mcpSetServerEnabledRequestSchema: Schema.Codec<McpSetServerEnabledRequest> =
  Schema.Struct({
    projectPath,
    name: serverName,
    enabled: Schema.Boolean,
    target: Schema.Literals(['server', 'project']),
    destination: Schema.optionalKey(destination),
  })

export const mcpSetServerExposureRequestSchema: Schema.Codec<McpSetServerExposureRequest> =
  Schema.Struct({
    projectPath,
    name: serverName,
    exposure: Schema.optionalKey(exposure),
    toolExposure: Schema.optionalKey(
      Schema.Record(nonEmpty(MAX_NAME_LENGTH), Schema.NullOr(exposure)),
    ),
  }).pipe(
    Schema.check(
      Schema.makeFilter((input) =>
        input.exposure !== undefined || input.toolExposure !== undefined
          ? undefined
          : 'Set the server exposure, a tool exposure, or both.',
      ),
    ),
  )

export const mcpAddServerRequestSchema: Schema.Codec<McpAddServerRequest> = Schema.Struct({
  projectPath,
  name: serverName,
  scope,
  destination: Schema.optionalKey(destination),
  entry: Schema.Record(Schema.String, mcpConfigValueSchema),
})

export const mcpInstallCatalogServerRequestSchema: Schema.Codec<McpInstallCatalogServerRequest> =
  Schema.Struct({
    projectPath,
    catalogName: serverName,
    scope,
    destination: Schema.optionalKey(destination),
  })

export const mcpImportPreviewRequestSchema: Schema.Codec<McpImportPreviewRequest> = Schema.Struct({
  projectPath,
  sources: Schema.optionalKey(Schema.Array(importSource)),
})

export const mcpImportApplyRequestSchema: Schema.Codec<McpImportApplyRequest> = Schema.Struct({
  projectPath,
  sources: Schema.optionalKey(Schema.Array(importSource)),
  fingerprints: Schema.Array(nonEmpty(MAX_NAME_LENGTH)).pipe(
    Schema.check(SchemaCheck.maxItems(MAX_FINGERPRINTS)),
  ),
  target: scope,
  conflictPolicy: Schema.Literals(['skip', 'replace', 'rename']),
})

const sessionId = nonEmpty(MAX_NAME_LENGTH)

export const mcpSessionRequestSchema: Schema.Codec<McpSessionRequest> = Schema.Struct({
  sessionId,
})

export const mcpSetSessionEnabledRequestSchema: Schema.Codec<McpSetSessionEnabledRequest> =
  Schema.Struct({ sessionId, enabled: Schema.Boolean })
