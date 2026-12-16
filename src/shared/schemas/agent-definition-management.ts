import { Schema } from '@shared/schema'
import { AGENT_AUTHORIZATION_MODES } from '@shared/types/agent-authorization'
import { SESSION_CAPABILITIES } from '@shared/types/session-capability'
import { THINKING_LEVELS } from '@shared/types/settings'

const scopeSchema = Schema.Literals(['project', 'portable-project', 'user'])
const importSourceSchema = Schema.Literals([
  'openwaggle',
  'codex',
  'claude-code',
  'cursor',
  'gemini-cli',
  'github-copilot',
  'opencode',
])
const sourceToolSchema = Schema.Union([importSourceSchema, Schema.Literal('auto')])

const importProvenanceSchema = Schema.Struct({
  sourceTool: importSourceSchema,
  sourcePath: Schema.String,
  sourceName: Schema.optionalKey(Schema.String),
  sourceDigest: Schema.String,
  importerVersion: Schema.Literal(1),
  baselineDigest: Schema.String,
  importedAt: Schema.Number,
})

const agentDefinitionDocumentSchema = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  $schema: Schema.optionalKey(Schema.String),
  name: Schema.String,
  description: Schema.String,
  model: Schema.optionalKey(Schema.String),
  reasoning: Schema.optionalKey(Schema.Literals(THINKING_LEVELS)),
  tools: Schema.optionalKey(Schema.Array(Schema.String)),
  skills: Schema.optionalKey(Schema.Array(Schema.String)),
  mcpServers: Schema.optionalKey(Schema.Array(Schema.String)),
  sessionCapabilities: Schema.optionalKey(Schema.Array(Schema.Literals(SESSION_CAPABILITIES))),
  authorizationMode: Schema.optionalKey(Schema.Literals(AGENT_AUTHORIZATION_MODES)),
  workspace: Schema.optionalKey(Schema.Literals(['share-parent', 'local', 'new-worktree'])),
  import: Schema.optionalKey(importProvenanceSchema),
  instructions: Schema.String,
})

const projectPathSchema = { projectPath: Schema.String }
const sourceFieldsSchema = {
  sourcePath: Schema.String,
  sourceTool: Schema.optionalKey(sourceToolSchema),
  sourceName: Schema.optionalKey(Schema.String),
}
/** An import into a project, or into the user scope with no project (the first-run dialog). */
const projectImportTarget = { ...projectPathSchema, targetScope: scopeSchema }
const userImportTarget = { targetScope: Schema.Literal('user') }

function importApplySchemas<const Target extends Schema.Struct.Fields>(target: Target) {
  return [
    Schema.Struct({
      operation: Schema.Literal('import-apply'),
      ...sourceFieldsSchema,
      ...target,
      expectedSourceDigest: Schema.String,
      replaceExisting: Schema.Literal(true),
      expectedContentDigest: Schema.String,
    }),
    Schema.Struct({
      operation: Schema.Literal('import-apply'),
      ...sourceFieldsSchema,
      ...target,
      expectedSourceDigest: Schema.String,
      replaceExisting: Schema.optionalKey(Schema.Literal(false)),
      expectedContentDigest: Schema.optionalKey(Schema.String),
    }),
  ] as const
}

export const agentDefinitionManagementCommandSchema = Schema.Union([
  Schema.Struct({ operation: Schema.Literal('list'), ...projectPathSchema }),
  Schema.Struct({
    operation: Schema.Literal('write'),
    ...projectPathSchema,
    scope: scopeSchema,
    document: agentDefinitionDocumentSchema,
    replaceExisting: Schema.optionalKey(Schema.Boolean),
    expectedContentDigest: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    operation: Schema.Literal('duplicate'),
    ...projectPathSchema,
    sourceName: Schema.String,
    targetName: Schema.String,
    targetScope: scopeSchema,
  }),
  Schema.Struct({
    operation: Schema.Literal('delete'),
    ...projectPathSchema,
    name: Schema.String,
    scope: scopeSchema,
    expectedContentDigest: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    operation: Schema.Literal('import-plan'),
    ...sourceFieldsSchema,
    ...projectImportTarget,
  }),
  Schema.Struct({
    operation: Schema.Literal('import-plan'),
    ...sourceFieldsSchema,
    ...userImportTarget,
  }),
  ...importApplySchemas(projectImportTarget),
  ...importApplySchemas(userImportTarget),
  Schema.Struct({
    operation: Schema.Literal('refresh-plan'),
    ...projectPathSchema,
    name: Schema.String,
    scope: Schema.optionalKey(scopeSchema),
  }),
  Schema.Struct({
    operation: Schema.Literal('refresh-apply'),
    ...projectPathSchema,
    name: Schema.String,
    scope: Schema.optionalKey(scopeSchema),
    expectedSourceDigest: Schema.String,
    expectedContentDigest: Schema.String,
    replaceModified: Schema.optionalKey(Schema.Boolean),
  }),
])

/** The optional argument of `agent-definitions:discover-imports`. */
export const agentDefinitionImportDiscoveryRequestSchema = Schema.Struct({
  projectPath: Schema.optionalKey(Schema.String),
  targetScope: Schema.optionalKey(scopeSchema),
})
