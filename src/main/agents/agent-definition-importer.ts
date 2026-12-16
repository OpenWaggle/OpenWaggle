import { createHash } from 'node:crypto'
import { canonicalJson } from '@shared/canonical-json'
import type {
  AgentDefinitionDocument,
  AgentDefinitionImportSource,
  AgentDefinitionScope,
} from '@shared/types/agent-definition'
import type {
  AgentDefinitionImportFieldPlan,
  AgentDefinitionImportPlan,
} from '@shared/types/agent-definition-management'
import { mapCodexAgent } from './agent-definition-codex-import'
import { mapForeignMarkdownAgent } from './agent-definition-foreign-markdown'
import { importPlanReview } from './agent-definition-import-review'
import { parseAgentDefinition } from './agent-definition-parser'
import { agentDefinitionPath } from './agent-definition-paths'
import {
  type AgentDefinitionSemanticCatalog,
  formatAgentDefinitionSemanticDiagnostics,
  validateAgentDefinitionSemantics,
} from './agent-definition-semantic-validation'
import {
  agentDefinitionDocumentDigest,
  agentDefinitionSemanticDigest,
} from './agent-definition-serializer'
import { readBoundedAgentDefinitionSource } from './agent-definition-source-reader'

interface ImporterInput {
  /** Leave it out for a user-scope import before a project is chosen. */
  readonly projectPath?: string
  readonly userHome?: string
  readonly sourcePath: string
  readonly sourceTool?: AgentDefinitionImportSource | 'auto'
  readonly sourceName?: string
  readonly targetScope: AgentDefinitionScope
  readonly now: number
  readonly semanticCatalog?: AgentDefinitionSemanticCatalog
}

export function detectAgentDefinitionImportSource(
  input: {
    readonly sourcePath: string
    readonly sourceTool?: AgentDefinitionImportSource | 'auto'
  },
  content: string,
) {
  if (input.sourceTool && input.sourceTool !== 'auto') return input.sourceTool
  const normalized = input.sourcePath.replaceAll('\\', '/').toLowerCase()
  const segments = normalized.split('/').filter(Boolean)
  if (normalized.endsWith('.toml')) return 'codex' as const
  if (segments.includes('.claude')) return 'claude-code' as const
  if (segments.includes('.cursor')) return 'cursor' as const
  if (segments.includes('.gemini')) return 'gemini-cli' as const
  if (
    segments.some((segment, index) => segment === '.github' && segments[index + 1] === 'agents') ||
    segments.includes('.copilot') ||
    normalized.endsWith('.agent.md')
  ) {
    return 'github-copilot' as const
  }
  // OpenCode's user folder is ~/.config/opencode, its project folder .opencode.
  if (
    segments.includes('.opencode') ||
    segments.some((segment, index) => segment === '.config' && segments[index + 1] === 'opencode')
  ) {
    return 'opencode' as const
  }
  try {
    parseAgentDefinition(content)
    return 'openwaggle' as const
  } catch {
    return 'claude-code' as const
  }
}

function canonicalFields(document: AgentDefinitionDocument) {
  return Object.entries(document).map(
    ([key, value]) =>
      ({
        sourceField: key === 'instructions' ? '$body' : key,
        targetField: key,
        disposition: 'mapped',
        detail: 'OpenWaggle field preserved.',
        sourceValue: value,
        mappedValue: value,
      }) satisfies AgentDefinitionImportFieldPlan,
  )
}

async function mappedSource(input: {
  readonly importer: ImporterInput
  readonly sourcePath: string
  readonly tool: AgentDefinitionImportSource
  readonly content: string
}) {
  const consumedSources = [{ sourcePath: input.sourcePath, content: input.content }]
  if (input.tool === 'openwaggle') {
    const document = parseAgentDefinition(input.content)
    const { import: _provenance, ...withoutImport } = document
    return {
      document: withoutImport,
      fields: canonicalFields(document),
      diagnostics: [],
      consumedSources,
    }
  }
  if (input.tool === 'codex') {
    return mapCodexAgent(
      {
        sourcePath: input.sourcePath,
        ...(input.importer.sourceName ? { sourceName: input.importer.sourceName } : {}),
        ...(input.importer.semanticCatalog ? { catalog: input.importer.semanticCatalog } : {}),
      },
      input.content,
    )
  }
  return {
    ...mapForeignMarkdownAgent({
      sourceTool: input.tool,
      sourcePath: input.sourcePath,
      markdown: input.content,
      ...(input.importer.semanticCatalog ? { catalog: input.importer.semanticCatalog } : {}),
    }),
    consumedSources,
  }
}

function importSourceDigest(
  sources: readonly { readonly sourcePath: string; readonly content: string }[],
) {
  return createHash('sha256').update(canonicalJson(sources)).digest('hex')
}

function selectedSourceName(sourceName: string | undefined) {
  return sourceName ? { sourceName } : {}
}

function resolveMappedSourceName(mapped: unknown, fallback: string | undefined) {
  if (
    typeof mapped === 'object' &&
    mapped !== null &&
    'sourceName' in mapped &&
    typeof mapped.sourceName === 'string'
  ) {
    return mapped.sourceName
  }
  return fallback
}

async function existingDigest(destinationPath: string) {
  try {
    const existing = await readBoundedAgentDefinitionSource({ sourcePath: destinationPath })
    return { digest: agentDefinitionDocumentDigest(existing.content) }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return {}
    const message = error instanceof Error ? error.message : String(error)
    return {
      diagnostic: `Existing Agent definition cannot be safely inspected: ${message}`,
    }
  }
}

function planStatus(diagnostics: readonly string[], existingDigest: string | undefined) {
  const status: AgentDefinitionImportPlan['status'] =
    diagnostics.length > 0 ? 'blocked' : existingDigest ? 'conflict' : 'ready'
  return status
}

function importDestination(input: ImporterInput, name: string) {
  return agentDefinitionPath({
    scope: input.targetScope,
    ...(input.projectPath === undefined ? {} : { projectPath: input.projectPath }),
    ...(input.userHome === undefined ? {} : { userHome: input.userHome }),
    name,
  })
}

export async function planAgentDefinitionImport(input: ImporterInput) {
  const source = await readBoundedAgentDefinitionSource({ sourcePath: input.sourcePath })
  const resolvedSourcePath = source.sourcePath
  const content = source.content
  const resolvedTool = detectAgentDefinitionImportSource(
    { ...input, sourcePath: resolvedSourcePath },
    content,
  )
  const mapped = await mappedSource({
    importer: input,
    sourcePath: resolvedSourcePath,
    tool: resolvedTool,
    content,
  })
  const resolvedSourceName = resolveMappedSourceName(mapped, input.sourceName)
  const sourceDigest = importSourceDigest(mapped.consumedSources)
  const baselineDigest = mapped.document
    ? agentDefinitionSemanticDigest(mapped.document)
    : undefined
  const document =
    mapped.document && baselineDigest
      ? {
          ...mapped.document,
          import: {
            sourceTool: resolvedTool,
            sourcePath: resolvedSourcePath,
            ...selectedSourceName(resolvedSourceName),
            sourceDigest,
            importerVersion: 1 as const,
            baselineDigest,
            importedAt: input.now,
          },
        }
      : undefined
  const destinationPath = importDestination(
    input,
    document?.name ?? input.sourceName ?? 'unresolved-import',
  )
  const existing = await existingDigest(destinationPath)
  const diagnostics = [
    ...mapped.diagnostics,
    ...(mapped.document && input.semanticCatalog
      ? formatAgentDefinitionSemanticDiagnostics(
          validateAgentDefinitionSemantics(mapped.document, input.semanticCatalog),
        )
      : []),
    ...(existing.diagnostic ? [existing.diagnostic] : []),
  ]
  const status = planStatus(diagnostics, existing.digest)
  const plan: AgentDefinitionImportPlan = {
    schemaVersion: 1,
    sourceTool: resolvedTool,
    sourcePath: resolvedSourcePath,
    sourceDigest,
    ...selectedSourceName(resolvedSourceName),
    targetScope: input.targetScope,
    destinationPath,
    status,
    fields: mapped.fields,
    diagnostics,
    ...importPlanReview({ status, fields: mapped.fields, diagnostics }),
    ...(document ? { document } : {}),
    ...(existing.digest ? { existingContentDigest: existing.digest } : {}),
  }
  return plan
}
