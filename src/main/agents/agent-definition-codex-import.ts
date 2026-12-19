import type { AgentDefinitionImportFieldPlan } from '@shared/types/agent-definition-management'
import { parseToml } from '../adapters/toml/toml'
import { mapImportedCapabilities } from './agent-definition-import-capabilities'
import { IMPORT_REASONING_LEVELS, mapImportedModel } from './agent-definition-import-model'
import type { AgentDefinitionSemanticCatalog } from './agent-definition-semantic-validation'
import { readBoundedAgentDefinitionSource } from './agent-definition-source-reader'
import { platformPath } from '../platform/platform-services'

function record(value: unknown) {
  const readonly: Readonly<Record<string, unknown>> | undefined =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value))
      : undefined
  return readonly
}

/** The Codex Agent config members the import maps, each still unchecked. */
interface CodexAgentFields {
  readonly agents?: unknown
  readonly config_file?: unknown
  readonly description?: unknown
  readonly developer_instructions?: unknown
  readonly instructions?: unknown
  readonly model?: unknown
  readonly model_reasoning_effort?: unknown
  readonly name?: unknown
}

function normalizedName(value: string) {
  const normalized = value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '')
  return normalized || undefined
}

interface CodexImportInput {
  readonly sourcePath: string
  readonly sourceName?: string
  readonly catalog?: AgentDefinitionSemanticCatalog
}

async function selectedRecord(input: CodexImportInput, content: string) {
  const path = platformPath()
  const root = record(await parseToml(content)) ?? {}
  const rootFields: CodexAgentFields = root
  const agents = record(rootFields.agents)
  if (!agents) return { selected: root, name: input.sourceName, additionalSources: [] }
  const names = Object.keys(agents).sort()
  const selectedName = input.sourceName ?? (names.length === 1 ? names[0] : undefined)
  if (!selectedName) {
    return {
      selected: undefined,
      diagnostic: `Codex config contains ${names.length} Agent entries; select one with --source-name.`,
      additionalSources: [],
    }
  }
  const selected = record(agents[selectedName])
  const selectedFields: CodexAgentFields | undefined = selected
  if (!selected || !selectedFields) {
    return {
      selected: undefined,
      diagnostic: `Codex Agent ${JSON.stringify(selectedName)} was not found.`,
      additionalSources: [],
    }
  }
  const configFile =
    typeof selectedFields.config_file === 'string' ? selectedFields.config_file : undefined
  if (!configFile) return { selected, name: selectedName, additionalSources: [] }
  const nestedSource = await readBoundedAgentDefinitionSource({
    sourcePath: configFile,
    containingDirectory: path.dirname(input.sourcePath),
  })
  const config = record(await parseToml(nestedSource.content)) ?? {}
  return {
    selected: { ...selected, ...config },
    name: selectedName,
    additionalSources: [nestedSource],
  }
}

function description(source: CodexAgentFields, name?: string) {
  const sourceValue = typeof source.description === 'string' ? source.description.trim() : ''
  return {
    sourceValue,
    value: sourceValue || (name ? `Imported Codex Agent ${name}.` : undefined),
  }
}

function instructions(source: CodexAgentFields) {
  const sourceValue =
    typeof source.developer_instructions === 'string'
      ? source.developer_instructions
      : typeof source.instructions === 'string'
        ? source.instructions
        : undefined
  return {
    sourceField: source.developer_instructions ? 'developer_instructions' : 'instructions',
    value: sourceValue?.trim(),
  }
}

function identity(input: {
  readonly selectedName?: string
  readonly sourcePath: string
  readonly source: CodexAgentFields
  readonly fields: AgentDefinitionImportFieldPlan[]
  readonly diagnostics: string[]
}) {
  const path = platformPath()
  // A standalone custom agent file names itself; Codex treats `name` as the source of truth.
  const ownName = typeof input.source.name === 'string' ? input.source.name.trim() : ''
  const name = normalizedName(
    input.selectedName ??
      (ownName || path.basename(input.sourcePath, path.extname(input.sourcePath))),
  )
  const mappedDescription = description(input.source, name)
  const mappedInstructions = instructions(input.source)
  if (!name) input.diagnostics.push('A valid target Agent name could not be derived.')
  if (!mappedInstructions.value) {
    input.diagnostics.push('The Codex Agent config has no developer_instructions or instructions.')
  }
  if (name) {
    input.fields.push({
      sourceField: input.selectedName ? 'agents.<name>' : ownName ? 'name' : '$filename',
      targetField: 'name',
      disposition: 'mapped',
      detail: 'Normalized to an OpenWaggle Agent name.',
      mappedValue: name,
    })
  }
  if (mappedDescription.value) {
    input.fields.push({
      sourceField: mappedDescription.sourceValue ? 'description' : '$default',
      targetField: 'description',
      disposition: mappedDescription.sourceValue ? 'mapped' : 'defaulted',
      detail: mappedDescription.sourceValue ? 'Mapped directly.' : 'The source had no description.',
      mappedValue: mappedDescription.value,
    })
  }
  if (mappedInstructions.value) {
    input.fields.push({
      sourceField: mappedInstructions.sourceField,
      targetField: 'instructions',
      disposition: 'mapped',
      detail: 'Mapped to the Markdown instruction body.',
      mappedValue: mappedInstructions.value,
    })
  }
  return {
    name,
    description: mappedDescription.value,
    instructions: mappedInstructions.value,
  }
}

function modelSettings(
  input: CodexImportInput,
  source: CodexAgentFields,
  fields: AgentDefinitionImportFieldPlan[],
) {
  const modelValue = typeof source.model === 'string' ? source.model.trim() : undefined
  const mapping = modelValue
    ? mapImportedModel({
        sourceTool: 'codex',
        sourceField: 'model',
        value: modelValue,
        ...(input.catalog?.models ? { models: input.catalog.models } : {}),
        ...(input.catalog?.resolveModel ? { resolveModel: input.catalog.resolveModel } : {}),
      })
    : undefined
  if (mapping) fields.push(mapping.field)
  const effort =
    typeof source.model_reasoning_effort === 'string' ? source.model_reasoning_effort : undefined
  const reasoning = IMPORT_REASONING_LEVELS.find((candidate) => candidate === effort)
  if (effort) {
    fields.push({
      sourceField: 'model_reasoning_effort',
      ...(reasoning ? { targetField: 'reasoning', mappedValue: reasoning } : {}),
      disposition: reasoning ? 'mapped' : 'dropped',
      detail: reasoning ? 'Mapped directly.' : 'Unsupported reasoning value.',
      ...(reasoning ? { sourceValue: effort } : {}),
    })
  }
  return { model: mapping?.model, reasoning }
}

/**
 * Session settings OpenWaggle decides for itself: approvals follow OpenWaggle's approval mode, the
 * provider comes with the model, and MCP servers are the caller's. `sandbox_mode` is translated
 * with the tools (`agent-definition-import-capabilities.ts`), since a read-only sandbox limits them.
 */
const IGNORED_BY_CODEX =
  'OpenWaggle decides this itself for an imported role, and never with more access than the caller has.'
const CODEX_FIELD_DETAILS: Readonly<Partial<Record<string, string>>> = {
  approval_policy: IGNORED_BY_CODEX,
  model_provider: IGNORED_BY_CODEX,
  mcp_servers: IGNORED_BY_CODEX,
  model_reasoning_summary: 'Only how much reasoning summary Codex shows; OpenWaggle shows Pi’s.',
  model_verbosity: 'Only how long Codex’s answers are; the instructions still apply.',
  skills: 'OpenWaggle cannot turn off single skills; the role keeps every skill the caller has.',
}

function dropRemaining(
  source: Readonly<Record<string, unknown>>,
  fields: AgentDefinitionImportFieldPlan[],
) {
  for (const key of Object.keys(source)) {
    if (fields.some((field) => field.sourceField === key)) continue
    fields.push({
      sourceField: key,
      disposition: 'dropped',
      detail: CODEX_FIELD_DETAILS[key] ?? 'No OpenWaggle v1 mapping exists for this Codex field.',
    })
  }
}

export async function mapCodexAgent(input: CodexImportInput, content: string) {
  const selected = await selectedRecord(input, content)
  const fields: AgentDefinitionImportFieldPlan[] = []
  const diagnostics = selected.diagnostic ? [selected.diagnostic] : []
  const consumedSources = [{ sourcePath: input.sourcePath, content }, ...selected.additionalSources]
  if (!selected.selected) {
    return { fields, diagnostics, consumedSources, sourceName: input.sourceName }
  }
  const mappedIdentity = identity({
    ...(selected.name ? { selectedName: selected.name } : {}),
    sourcePath: input.sourcePath,
    source: selected.selected,
    fields,
    diagnostics,
  })
  const { model, reasoning } = modelSettings(input, selected.selected, fields)
  const capabilities = mapImportedCapabilities({
    context: {
      sourceTool: 'codex',
      ...(input.catalog?.tools ? { tools: input.catalog.tools } : {}),
    },
    metadata: selected.selected,
  })
  fields.push(...capabilities.fields)
  dropRemaining(selected.selected, fields)
  return {
    ...(mappedIdentity.name && mappedIdentity.description && mappedIdentity.instructions
      ? {
          document: {
            schemaVersion: 1 as const,
            name: mappedIdentity.name,
            description: mappedIdentity.description,
            ...(model ? { model } : {}),
            ...(reasoning ? { reasoning } : {}),
            ...(capabilities.tools ? { tools: capabilities.tools } : {}),
            instructions: mappedIdentity.instructions,
          },
        }
      : {}),
    fields,
    diagnostics,
    consumedSources,
    sourceName: selected.name,
  }
}
