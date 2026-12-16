import type { AgentDefinitionImportSource } from '@shared/types/agent-definition'
import { mcpNamespace } from '../domain/mcp/config/mcp-server-config'
import {
  BUILTIN_AND_NATIVE_TOOL_NAMES,
  isAllToolsEntry,
  translateImportedToolName,
} from './agent-definition-import-tool-names'

/** The project catalogs a tool translation checks names against. */
export interface ImportToolContext {
  readonly sourceTool: AgentDefinitionImportSource
  /** Undefined when the project's tool catalog did not load: only built-in names are used. */
  readonly tools?: readonly string[]
  /** Undefined when the MCP configuration did not load: no MCP tool name is translated. */
  readonly mcpServers?: readonly string[]
}

type EntryTranslation =
  | { readonly kind: 'all' }
  | { readonly kind: 'tools'; readonly names: readonly string[] }
  | { readonly kind: 'harness' }
  | { readonly kind: 'untranslated'; readonly reason: string }

const SPECIFIER = /^([^()]+)\((.*)\)$/s
const CLAUDE_MCP_TOOL = /^mcp__([A-Za-z0-9_-]+)__(.+)$/
const COPILOT_MCP_TOOL = /^([A-Za-z0-9._-]+)\/(.+)$/

/** Every tool the project offers now: the catalog, or the built-in tools without one. */
export function availableImportTools(context: ImportToolContext) {
  return context.tools ?? BUILTIN_AND_NATIVE_TOOL_NAMES
}

/** A tool-name list as each tool writes it: a YAML list, or a comma-separated string. */
export function importedToolEntries(value: unknown) {
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
  }
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
    return value.map((entry: string) => entry.trim()).filter(Boolean)
  }
  return undefined
}

function configuredNamespace(context: ImportToolContext, server: string) {
  const namespace = mcpNamespace(server)
  return context.mcpServers?.some((configured) => mcpNamespace(configured) === namespace)
    ? namespace
    : undefined
}

/** `mcp__server__tool` (`claude-code`) and `server/tool` (`github-copilot`) name a server's tool. */
function translateMcpEntry(context: ImportToolContext, entry: string) {
  const claude = context.sourceTool === 'claude-code' ? CLAUDE_MCP_TOOL.exec(entry) : null
  const copilot = context.sourceTool === 'github-copilot' ? COPILOT_MCP_TOOL.exec(entry) : null
  const [, server, tool] = claude ?? copilot ?? []
  if (!server || !tool) return undefined
  const namespace = configuredNamespace(context, server)
  if (!namespace) {
    return {
      kind: 'untranslated',
      reason: `MCP server ${JSON.stringify(server)} is not configured in OpenWaggle`,
    } satisfies EntryTranslation
  }
  return { kind: 'tools', names: [`${namespace}__${tool}`] } satisfies EntryTranslation
}

/** One entry of an allowlist, as the OpenWaggle tools it may use; never more than it names. */
export function translateAllowedEntry(context: ImportToolContext, entry: string) {
  if (isAllToolsEntry(entry)) return { kind: 'all' } satisfies EntryTranslation
  const specifier = SPECIFIER.exec(entry)
  if (specifier) {
    return {
      kind: 'untranslated',
      reason: `it limits ${specifier[1]?.trim() ?? 'the tool'} to ${JSON.stringify(specifier[2] ?? '')}, which OpenWaggle cannot express`,
    } satisfies EntryTranslation
  }
  const mcp = translateMcpEntry(context, entry)
  if (mcp) return mcp
  const translation = translateImportedToolName(context.sourceTool, entry)
  if (translation === 'harness') return { kind: 'harness' } satisfies EntryTranslation
  if (!translation) {
    return {
      kind: 'untranslated',
      reason: 'OpenWaggle has no equivalent',
    } satisfies EntryTranslation
  }
  const available = new Set<string>(availableImportTools(context))
  const names = translation.filter((name) => available.has(name))
  return names.length > 0
    ? ({ kind: 'tools', names } satisfies EntryTranslation)
    : ({
        kind: 'untranslated',
        reason: `its OpenWaggle tool (${translation.join(', ')}) is not available here`,
      } satisfies EntryTranslation)
}

export interface TranslatedToolList {
  /** True when the list allows every tool (`*`): the OpenWaggle list is left out. */
  readonly all: boolean
  readonly names: readonly string[]
  readonly untranslated: readonly string[]
  readonly harness: readonly string[]
}

export function translateAllowedTools(context: ImportToolContext, entries: readonly string[]) {
  const translated = entries.map((entry) => ({
    entry,
    translation: translateAllowedEntry(context, entry),
  }))
  const names = translated.flatMap(({ translation }) =>
    translation.kind === 'tools' ? translation.names : [],
  )
  return {
    all: translated.some(({ translation }) => translation.kind === 'all'),
    names: [...new Set(names)],
    untranslated: translated.flatMap(({ entry, translation }) =>
      translation.kind === 'untranslated' ? [`${entry} (${translation.reason})`] : [],
    ),
    harness: translated.flatMap(({ entry, translation }) =>
      translation.kind === 'harness' ? [entry] : [],
    ),
  } satisfies TranslatedToolList
}

/** What a denied entry removes. A denied tool with a specifier removes the whole tool. */
export interface DeniedTools {
  readonly names: ReadonlySet<string>
  readonly mcpNamespaces: ReadonlySet<string>
  readonly all: boolean
  /** Entries with no known OpenWaggle tool: nothing is removed for them, so a person checks. */
  readonly unrecognized: readonly string[]
}

function deniedMcpNamespace(context: ImportToolContext, entry: string) {
  const parts =
    CLAUDE_MCP_TOOL.exec(entry) ??
    (context.sourceTool === 'github-copilot' ? COPILOT_MCP_TOOL.exec(entry) : null)
  return parts?.[1] ? mcpNamespace(parts[1]) : undefined
}

/** What one source field takes away from a role's tools. */
export interface ImportToolRestriction {
  readonly denied?: DeniedTools
  readonly readOnly?: boolean
  readonly ask?: boolean
}

type DeniedEntry =
  | { readonly kind: 'all' }
  | { readonly kind: 'tools'; readonly names: readonly string[] }
  | { readonly kind: 'mcp'; readonly namespace: string }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'unrecognized' }

function deniedEntry(context: ImportToolContext, entry: string) {
  const base = SPECIFIER.exec(entry)?.[1]?.trim() ?? entry
  if (isAllToolsEntry(base)) return { kind: 'all' } satisfies DeniedEntry
  const translation = translateImportedToolName(context.sourceTool, base)
  if (translation === 'harness') return { kind: 'nothing' } satisfies DeniedEntry
  if (translation) return { kind: 'tools', names: translation } satisfies DeniedEntry
  const namespace = deniedMcpNamespace(context, base)
  if (namespace) return { kind: 'mcp', namespace } satisfies DeniedEntry
  return { kind: 'unrecognized' } satisfies DeniedEntry
}

export function translateDeniedTools(context: ImportToolContext, entries: readonly string[]) {
  const denied = entries.map((entry) => ({ entry, effect: deniedEntry(context, entry) }))
  return {
    names: new Set(denied.flatMap(({ effect }) => (effect.kind === 'tools' ? effect.names : []))),
    mcpNamespaces: new Set(
      denied.flatMap(({ effect }) => (effect.kind === 'mcp' ? [effect.namespace] : [])),
    ),
    all: denied.some(({ effect }) => effect.kind === 'all'),
    unrecognized: denied.flatMap(({ entry, effect }) =>
      effect.kind === 'unrecognized' ? [entry] : [],
    ),
  } satisfies DeniedTools
}

/** `base` without what `denied` removes; an MCP pattern of a denied server goes as a whole. */
export function withoutDeniedTools(base: readonly string[], denied: DeniedTools) {
  if (denied.all) return []
  return base.filter((name) => {
    if (denied.names.has(name)) return false
    const namespace = CLAUDE_MCP_TOOL.exec(name)?.[1]
    return namespace === undefined || !denied.mcpNamespaces.has(`mcp__${namespace}`)
  })
}
