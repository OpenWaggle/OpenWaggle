import type { AgentDefinitionImportFieldPlan } from '@shared/types/agent-definition-management'
import { isRecord } from '@shared/utils/validation'
import {
  type ImportPermissionFields,
  readImportPermissionRules,
} from './agent-definition-import-permissions'
import { READ_ONLY_TOOL_NAMES } from './agent-definition-import-tool-names'
import {
  availableImportTools,
  type DeniedTools,
  type ImportToolContext,
  type ImportToolRestriction,
  importedToolEntries,
  translateAllowedTools,
  translateDeniedTools,
  withoutDeniedTools,
} from './agent-definition-import-tools'

/**
 * Tool access of a foreign Agent, translated so the result never allows more than the source:
 *
 * - An allowlist keeps only the entries that translate; an entry with no OpenWaggle tool, or with a
 *   limit OpenWaggle cannot express (`Bash(git status:*)`), is left out, never widened to the whole
 *   tool, and the field is `incompatible`.
 * - A deny list (`disallowedTools`, OpenCode `tools: { write: false }` and deny rules, Codex
 *   `features.shell_tool = false`) is subtracted from the allowlist, or, with no allowlist, from
 *   the tools the project offers now, which also leaves out MCP tools and tools added later.
 * - Read-only modes (Cursor `readonly`, Codex `sandbox_mode = "read-only"`, `claude-code`'s `permissionMode: plan`) keep only read, grep,
 *   find and ls, so read-only shell commands are lost.
 * - An OpenCode `ask` rule turns on `authorizationMode: ask-for-approval` for the whole Agent.
 *
 * Every approximation is `incompatible`, which makes the plan need review.
 */
type Fields = AgentDefinitionImportFieldPlan[]

type Restriction = ImportToolRestriction

/** The front matter fields that decide an Agent's tools. */
interface CapabilityFields extends ImportPermissionFields {
  readonly tools?: unknown
  readonly disallowedTools?: unknown
  readonly readonly?: unknown
  readonly permissionMode?: unknown
  readonly features?: unknown
  readonly sandbox_mode?: unknown
}

/** Codex's shell tool runs whichever shell the system has. */
const SHELL_DENIED: DeniedTools = {
  names: new Set(['bash', 'powershell']),
  mcpNamespaces: new Set(),
  all: false,
  unrecognized: [],
}

function field(
  sourceField: string,
  disposition: AgentDefinitionImportFieldPlan['disposition'],
  detail: string,
  sourceValue: unknown,
) {
  return { sourceField, disposition, detail, sourceValue } satisfies AgentDefinitionImportFieldPlan
}

function readAllowlist(context: ImportToolContext, value: unknown, fields: Fields) {
  if (value === undefined || isRecord(value)) return undefined
  const entries = importedToolEntries(value)
  if (!entries) {
    fields.push(
      field('tools', 'incompatible', 'Not a tool list, so the role gets no tools.', value),
    )
    return { all: false, names: [], untranslated: [], harness: [] }
  }
  const translated = translateAllowedTools(context, entries)
  const harness = translated.harness.length
    ? ` ${translated.harness.join(', ')} belong to the source tool's own harness and change no access.`
    : ''
  fields.push(
    translated.untranslated.length === 0
      ? field('tools', 'mapped', `Translated to OpenWaggle tool names.${harness}`, value)
      : field(
          'tools',
          'incompatible',
          `Left out, so the role allows less than the source: ${translated.untranslated.join('; ')}.${harness}`,
          value,
        ),
  )
  return translated
}

function denyListRestriction(
  context: ImportToolContext,
  key: string,
  entries: readonly string[],
  value: unknown,
  fields: Fields,
) {
  const denied = translateDeniedTools(context, entries)
  fields.push(
    denied.unrecognized.length === 0
      ? field(key, 'mapped', 'Removed from the role’s tools.', value)
      : field(
          key,
          'incompatible',
          `No OpenWaggle tool is known for ${denied.unrecognized.join(', ')}, so nothing was removed for them; check the role’s tools.`,
          value,
        ),
  )
  return { denied } satisfies Restriction
}

function claudeCodeRestrictions(
  context: ImportToolContext,
  metadata: CapabilityFields,
  fields: Fields,
) {
  const restrictions: Restriction[] = []
  if (metadata.disallowedTools !== undefined) {
    const entries = importedToolEntries(metadata.disallowedTools) ?? ['*']
    restrictions.push(
      denyListRestriction(context, 'disallowedTools', entries, metadata.disallowedTools, fields),
    )
  }
  return [...restrictions, ...permissionModeRestrictions(metadata.permissionMode, fields)]
}

function permissionModeRestrictions(mode: unknown, fields: Fields) {
  if (mode === undefined) return []
  if (mode === 'plan') {
    const detail = 'Plan mode: only read, grep, find and ls are kept.'
    fields.push(field('permissionMode', 'incompatible', detail, mode))
    const readOnly: Restriction = { readOnly: true }
    return [readOnly]
  }
  const defaultMode = mode === 'default' || mode === 'manual'
  fields.push(
    defaultMode
      ? field(
          'permissionMode',
          'mapped',
          'The default mode: OpenWaggle’s authorization applies.',
          mode,
        )
      : field(
          'permissionMode',
          'dropped',
          'OpenWaggle’s own authorization applies; a foreign permission mode never widens it.',
          mode,
        ),
  )
  return []
}

function openCodeToolMap(context: ImportToolContext, value: unknown, fields: Fields) {
  if (!isRecord(value)) return []
  const disabled = Object.entries(value).flatMap(([name, enabled]) =>
    enabled === false ? [name] : [],
  )
  return [denyListRestriction(context, 'tools', disabled, value, fields)]
}

function codexFeatures(value: unknown, fields: Fields) {
  if (!isRecord(value)) return []
  const disabled = Object.entries(value).flatMap(([name, enabled]) =>
    enabled === false ? [name] : [],
  )
  const shellOff = disabled.includes('shell_tool')
  const others = disabled.filter((name) => name !== 'shell_tool')
  fields.push(
    others.length === 0
      ? field(
          'features',
          'mapped',
          shellOff
            ? 'shell_tool = false removes bash and powershell.'
            : 'No feature is turned off.',
          value,
        )
      : field(
          'features',
          'incompatible',
          `OpenWaggle cannot turn off ${others.join(', ')}; check the role’s tools.`,
          value,
        ),
  )
  return shellOff ? [{ denied: SHELL_DENIED }] : []
}

function cursorReadonly(value: unknown, fields: Fields) {
  if (value === undefined) return []
  // Anything but `false` may mean read-only, so it is read as read-only.
  if (value === false) {
    fields.push(field('readonly', 'mapped', 'Not read-only: the tools are unchanged.', value))
    return []
  }
  const detail =
    'Read-only: only read, grep, find and ls are kept, so read-only shell commands are lost.'
  fields.push(field('readonly', 'incompatible', detail, value))
  const readOnly: Restriction = { readOnly: true }
  return [readOnly]
}

/**
 * Codex's `sandbox_mode` in a custom agent file. `read-only` is read as read-only, like Cursor's
 * `readonly`, so an explorer role never arrives able to write or run the shell; a writable sandbox
 * leaves the tools as they are, and OpenWaggle's own approval mode applies.
 */
function codexSandbox(value: unknown, fields: Fields) {
  if (value === undefined) return []
  if (value === 'workspace-write' || value === 'danger-full-access') {
    const detail =
      'A writable sandbox: the tools are unchanged, and OpenWaggle’s approval mode applies.'
    fields.push(field('sandbox_mode', 'mapped', detail, value))
    return []
  }
  // Anything else, an unknown value included, is read as read-only.
  const detail =
    value === 'read-only'
      ? 'Read-only sandbox: only read, grep, find and ls are kept, so read-only shell commands are lost.'
      : 'An unknown sandbox, read as read-only: only read, grep, find and ls are kept.'
  fields.push(field('sandbox_mode', 'incompatible', detail, value))
  const readOnly: Restriction = { readOnly: true }
  return [readOnly]
}

function sourceRestrictions(context: ImportToolContext, known: CapabilityFields, fields: Fields) {
  const { sourceTool } = context
  const restrictions: Restriction[] = [
    ...(sourceTool === 'claude-code' ? claudeCodeRestrictions(context, known, fields) : []),
    ...(sourceTool === 'cursor' ? cursorReadonly(known.readonly, fields) : []),
    ...(sourceTool === 'opencode' ? openCodeToolMap(context, known.tools, fields) : []),
    ...(sourceTool === 'opencode' ? readImportPermissionRules(context, known, fields) : []),
    ...(sourceTool === 'codex' ? codexFeatures(known.features, fields) : []),
    ...(sourceTool === 'codex' ? codexSandbox(known.sandbox_mode, fields) : []),
  ]
  return restrictions
}

function removesSomething(denied: DeniedTools) {
  return denied.all || denied.names.size > 0 || denied.mcpNamespaces.size > 0
}

function combinedTools(
  context: ImportToolContext,
  allowed: readonly string[] | undefined,
  restrictions: readonly Restriction[],
) {
  const denials = restrictions.flatMap((restriction) =>
    restriction.denied && removesSomething(restriction.denied) ? [restriction.denied] : [],
  )
  const readOnly = restrictions.some((restriction) => restriction.readOnly)
  if (denials.length === 0 && !readOnly) return allowed
  let tools: readonly string[] = allowed ?? availableImportTools(context)
  for (const denied of denials) tools = withoutDeniedTools(tools, denied)
  const readOnlyNames = new Set<string>(READ_ONLY_TOOL_NAMES)
  return readOnly ? tools.filter((name) => readOnlyNames.has(name)) : tools
}

export function mapImportedCapabilities(input: {
  readonly context: ImportToolContext
  readonly metadata: CapabilityFields
}) {
  const fields: Fields = []
  const known = input.metadata
  const allowlist = readAllowlist(input.context, known.tools, fields)
  const allowed = allowlist && !allowlist.all ? allowlist.names : undefined
  const restrictions = sourceRestrictions(input.context, input.metadata, fields)
  const tools = combinedTools(input.context, allowed, restrictions)
  // A read-only mode already says what it keeps; this note is for a list cut from today's tools.
  const onlyReadOnly = restrictions.every((restriction) => restriction.readOnly === true)
  if (allowed === undefined && tools !== undefined && !onlyReadOnly) {
    fields.push({
      sourceField: '$tools',
      targetField: 'tools',
      disposition: 'incompatible',
      detail:
        'The source allowed every tool except the ones it removed; the role lists the tools available now instead, without MCP tools or tools added later.',
      mappedValue: tools,
    })
  }
  const ask = restrictions.some((restriction) => restriction.ask)
  const toolList: string[] | undefined = tools === undefined ? undefined : [...tools]
  return {
    ...(toolList === undefined ? {} : { tools: toolList }),
    ...(ask ? { authorizationMode: 'ask-for-approval' as const } : {}),
    fields,
  }
}
