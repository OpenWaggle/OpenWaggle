import type {
  AgentDefinitionDocument,
  AgentDefinitionImportSource,
} from '@shared/types/agent-definition'
import type { AgentDefinitionImportFieldPlan } from '@shared/types/agent-definition-management'
import { parseDocument } from 'yaml'
import { mapImportedCapabilities } from './agent-definition-import-capabilities'
import { IMPORT_REASONING_LEVELS, mapImportedModel } from './agent-definition-import-model'
import { isAgentDefinitionName } from './agent-definition-name'
import { platformPath } from '../platform/platform-services'
import type { AgentDefinitionSemanticCatalog } from './agent-definition-semantic-validation'

const FRONTMATTER_BODY_CAPTURE = 2

/** Foreign front matter, read by the documented keys of each tool. */
type ForeignMetadata = Readonly<Record<string, unknown>>

interface ForeignMarkdownMapping {
  readonly document?: Omit<AgentDefinitionDocument, 'import'>
  readonly fields: readonly AgentDefinitionImportFieldPlan[]
  readonly diagnostics: readonly string[]
}

function split(markdown: string) {
  const normalized = markdown.replaceAll('\r\n', '\n').trimStart()
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(normalized)
  if (!match) return { metadata: {}, body: normalized.trim() }
  const document = parseDocument(match[1] ?? '', { schema: 'core', uniqueKeys: true })
  if (document.errors.length > 0) {
    throw new Error(`Invalid foreign Agent YAML: ${document.errors[0]?.message ?? 'unknown error'}`)
  }
  const value: unknown = document.toJS({ maxAliasCount: 0 })
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Foreign Agent frontmatter must be an object.')
  }
  return {
    metadata: Object.fromEntries(Object.entries(value)),
    body: (match[FRONTMATTER_BODY_CAPTURE] ?? '').trim(),
  }
}

function normalizedName(value: unknown, sourcePath: string) {
  const path = platformPath()
  const filename = path
    .basename(sourcePath)
    .replace(/\.agent\.md$/i, '')
    .replace(/\.md$/i, '')
  const raw = typeof value === 'string' && value.trim() ? value.trim() : filename
  const normalized = raw
    .toLocaleLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
  return isAgentDefinitionName(normalized) ? normalized : undefined
}

function stringValue(record: ForeignMetadata, keys: readonly string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return { key, value: value.trim() }
  }
  return undefined
}

function mapped(
  sourceField: string,
  targetField: string,
  sourceValue: unknown,
  mappedValue: unknown,
  detail = 'Mapped directly.',
) {
  return {
    sourceField,
    targetField,
    disposition: 'mapped',
    detail,
    sourceValue,
    mappedValue,
  } satisfies AgentDefinitionImportFieldPlan
}

function dropped(sourceField: string, _sourceValue: unknown, detail: string) {
  return {
    sourceField,
    disposition: 'dropped',
    detail,
  } satisfies AgentDefinitionImportFieldPlan
}

/** The front-matter members read by name; the rest are read by the key lists below. */
interface ForeignAgentMetadataFields {
  readonly name?: unknown
  readonly isolation?: unknown
  readonly kind?: unknown
}

function mapIdentity(input: {
  readonly metadata: ForeignMetadata
  readonly sourcePath: string
  readonly sourceTool: string
  readonly fields: AgentDefinitionImportFieldPlan[]
  readonly diagnostics: string[]
}) {
  const metadata: ForeignAgentMetadataFields = input.metadata
  const name = normalizedName(metadata.name, input.sourcePath)
  if (!name) {
    input.diagnostics.push('A valid target Agent name could not be derived.')
    return {}
  }
  input.fields.push(mapped(metadata.name ? 'name' : '$filename', 'name', metadata.name, name))
  const source = stringValue(input.metadata, ['description', 'summary'])
  const description = source?.value ?? `Imported ${input.sourceTool} Agent ${name}.`
  input.fields.push(
    source
      ? mapped(source.key, 'description', source.value, description)
      : {
          sourceField: '$default',
          targetField: 'description',
          disposition: 'defaulted',
          detail: 'The source had no description.',
          mappedValue: description,
        },
  )
  return { name, description }
}

function mapInstructions(input: {
  readonly metadata: ForeignMetadata
  readonly body: string
  readonly fields: AgentDefinitionImportFieldPlan[]
  readonly diagnostics: string[]
}) {
  const source = stringValue(input.metadata, [
    'instructions',
    'systemPrompt',
    'system_prompt',
    'prompt',
  ])
  const instructions = input.body || source?.value
  if (!instructions) {
    input.diagnostics.push('The source has no Markdown body or instruction field.')
    return undefined
  }
  input.fields.push(
    mapped(
      input.body ? '$body' : (source?.key ?? '$body'),
      'instructions',
      input.body || source?.value,
      instructions,
    ),
  )
  return instructions
}

type ForeignSourceTool = Exclude<AgentDefinitionImportSource, 'openwaggle' | 'codex'>

function mapModel(
  metadata: ForeignMetadata,
  sourceTool: ForeignSourceTool,
  catalog: AgentDefinitionSemanticCatalog | undefined,
  fields: AgentDefinitionImportFieldPlan[],
) {
  const source = stringValue(metadata, ['model'])
  if (!source) return undefined
  const mapping = mapImportedModel({
    sourceTool,
    sourceField: source.key,
    value: source.value,
    ...(catalog?.models ? { models: catalog.models } : {}),
    ...(catalog?.resolveModel ? { resolveModel: catalog.resolveModel } : {}),
  })
  fields.push(mapping.field)
  return mapping
}

function mapOptionalMetadata(
  input: {
    readonly metadata: ForeignMetadata
    readonly sourceTool: ForeignSourceTool
    readonly catalog: AgentDefinitionSemanticCatalog | undefined
  },
  fields: AgentDefinitionImportFieldPlan[],
) {
  const { metadata } = input
  const modelMapping = mapModel(metadata, input.sourceTool, input.catalog, fields)
  const model = modelMapping?.model
  const variantReasoning = modelMapping?.variantReasoning
  // `claude-code` calls it `effort`.
  const reasoningSource = stringValue(metadata, ['reasoning', 'reasoningEffort', 'effort'])
  const reasoning =
    IMPORT_REASONING_LEVELS.find((candidate) => candidate === reasoningSource?.value) ??
    (reasoningSource ? undefined : variantReasoning)
  if (reasoningSource) {
    fields.push(
      reasoning
        ? mapped(reasoningSource.key, 'reasoning', reasoningSource.value, reasoning)
        : dropped(reasoningSource.key, reasoningSource.value, 'Unsupported reasoning value.'),
    )
  }
  const { isolation }: ForeignAgentMetadataFields = metadata
  const workspace = isolation === 'worktree' ? ('new-worktree' as const) : undefined
  if (isolation !== undefined) {
    fields.push(
      workspace
        ? mapped('isolation', 'workspace', isolation, workspace)
        : dropped('isolation', isolation, 'Unsupported isolation mode.'),
    )
  }
  return { model, reasoning, workspace }
}

/**
 * Skills and MCP servers are left out, so the role keeps the caller's. In `claude-code`, `skills`
 * preloads skills that stay available anyway, and every tool's `mcpServers` adds servers (often
 * inline ones) on top of the inherited ones, while OpenWaggle's lists can only narrow; copying
 * them would take access away instead. Both need review, since the role may expect them.
 */
const ADDITIVE_FIELDS: Readonly<Record<string, string>> = {
  skills:
    'OpenWaggle loads skills when they are needed and has no preloading; the role keeps every skill the caller has.',
  mcpServers:
    'The source adds these MCP servers for the Agent; OpenWaggle does not create servers on import, and the role keeps every server the caller has. Configure any missing server in OpenWaggle.',
  'mcp-servers':
    'The source adds these MCP servers for the Agent; OpenWaggle does not create servers on import, and the role keeps every server the caller has. Configure any missing server in OpenWaggle.',
  hooks: 'OpenWaggle does not run another tool’s hooks.',
}

function dropForeignCapabilities(
  metadata: ForeignMetadata,
  fields: AgentDefinitionImportFieldPlan[],
) {
  for (const [key, detail] of Object.entries(ADDITIVE_FIELDS)) {
    if (metadata[key] !== undefined) fields.push(dropped(key, metadata[key], detail))
  }
  const { kind }: ForeignAgentMetadataFields = metadata
  if (kind !== undefined) {
    fields.push(
      kind === 'local'
        ? dropped('kind', kind, 'A local Agent, as every OpenWaggle role is.')
        : {
            sourceField: 'kind',
            disposition: 'incompatible',
            detail: 'A remote Agent runs elsewhere; only its instructions were imported.',
            sourceValue: kind,
          },
    )
  }
  for (const [key, value] of Object.entries(metadata)) {
    if (fields.some((field) => field.sourceField === key)) continue
    fields.push(dropped(key, value, 'No OpenWaggle v1 mapping exists for this field.'))
  }
}

export function mapForeignMarkdownAgent(input: {
  readonly sourceTool: ForeignSourceTool
  readonly sourcePath: string
  readonly markdown: string
  readonly catalog?: AgentDefinitionSemanticCatalog
}) {
  const { metadata, body } = split(input.markdown)
  const fields: AgentDefinitionImportFieldPlan[] = []
  const diagnostics: string[] = []
  const { name, description } = mapIdentity({ ...input, metadata, fields, diagnostics })
  const instructions = mapInstructions({ metadata, body, fields, diagnostics })
  const { model, reasoning, workspace } = mapOptionalMetadata(
    { metadata, sourceTool: input.sourceTool, catalog: input.catalog },
    fields,
  )
  const capabilities = mapImportedCapabilities({
    context: {
      sourceTool: input.sourceTool,
      ...(input.catalog?.tools ? { tools: input.catalog.tools } : {}),
      ...(input.catalog?.mcpServers ? { mcpServers: input.catalog.mcpServers } : {}),
    },
    metadata,
  })
  fields.push(...capabilities.fields)
  dropForeignCapabilities(metadata, fields)
  const mapping: ForeignMarkdownMapping = {
    ...(name && description && instructions
      ? {
          document: {
            schemaVersion: 1,
            name,
            description,
            ...(model ? { model } : {}),
            ...(reasoning ? { reasoning } : {}),
            ...(capabilities.tools ? { tools: capabilities.tools } : {}),
            ...(capabilities.authorizationMode
              ? { authorizationMode: capabilities.authorizationMode }
              : {}),
            ...(workspace ? { workspace } : {}),
            instructions,
          },
        }
      : {}),
    fields,
    diagnostics,
  }
  return mapping
}
