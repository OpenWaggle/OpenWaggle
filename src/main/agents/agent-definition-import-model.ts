import type {
  AgentDefinitionDocument,
  AgentDefinitionImportSource,
} from '@shared/types/agent-definition'
import type { AgentDefinitionImportFieldPlan } from '@shared/types/agent-definition-management'

/**
 * Pi's own model resolution, behind a port: the adapter (`adapters/pi/agent-definition-model-
 * resolver.ts`) runs Pi's `resolveCliModel` fuzzy match, which prefers an alias over a dated
 * snapshot and then the latest. `preferredProviders` are tried when the text alone does not name
 * one model a signed-in provider serves. Only a model in Pi's catalog resolves.
 */
export type AgentDefinitionModelResolver = (request: {
  readonly text: string
  readonly preferredProviders: readonly string[]
}) =>
  | { readonly status: 'resolved'; readonly model: string }
  | { readonly status: 'unresolved'; readonly detail: string }

export type ImportReasoning = NonNullable<AgentDefinitionDocument['reasoning']>

export const IMPORT_REASONING_LEVELS: readonly ImportReasoning[] = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]

/**
 * The provider each tool's bare model ids belong to, tried in order: `claude-code`'s `sonnet` is
 * Anthropic's, Codex's `gpt-…` is the ChatGPT sign-in (`openai-codex`) or the API, Gemini CLI's is
 * Google's and Copilot's is GitHub Copilot's. Cursor serves many providers' models under their own
 * ids, so its ids resolve only when Pi finds one model for them.
 */
const NATIVE_PROVIDERS: Readonly<Record<AgentDefinitionImportSource, readonly string[]>> = {
  'claude-code': ['anthropic'],
  codex: ['openai-codex', 'openai'],
  'gemini-cli': ['google'],
  'github-copilot': ['github-copilot'],
  cursor: [],
  opencode: [],
  openwaggle: [],
}

/** Cursor's `model-id[option=value]` and OpenCode's `provider/model#variant` suffixes. */
function splitModelSuffix(value: string) {
  const bracket = /^(.+?)\[[^\]]*\]$/.exec(value)
  if (bracket?.[1]) return { text: bracket[1], variant: undefined }
  const hash = value.lastIndexOf('#')
  if (hash > 0) return { text: value.slice(0, hash), variant: value.slice(hash + 1) }
  return { text: value, variant: undefined }
}

interface ModelMapping {
  readonly model?: string
  /** A reasoning level the model text carried (`#high`), used when the source sets none. */
  readonly variantReasoning?: ImportReasoning
  readonly field: AgentDefinitionImportFieldPlan
}

function droppedModel(sourceField: string, sourceValue: string, detail: string) {
  const mapping: ModelMapping = {
    field: { sourceField, disposition: 'dropped', detail, sourceValue },
  }
  return mapping
}

function resolvedModel(input: {
  readonly sourceField: string
  readonly sourceValue: string
  readonly model: string
  readonly detail: string
  readonly variant: string | undefined
}) {
  const variantReasoning = IMPORT_REASONING_LEVELS.find((level) => level === input.variant)
  const mapping: ModelMapping = {
    model: input.model,
    ...(variantReasoning ? { variantReasoning } : {}),
    field: {
      sourceField: input.sourceField,
      targetField: 'model',
      disposition: 'mapped',
      detail: input.detail,
      sourceValue: input.sourceValue,
      mappedValue: input.model,
    },
  }
  return mapping
}

/**
 * The model of a foreign Agent as an OpenWaggle `provider/model`. `inherit` leaves the model out,
 * so the Session's model is used, which is what `inherit` means in every tool that has it. A
 * model Pi cannot resolve is left out too, and dropped with Pi's reason, never guessed.
 */
export function mapImportedModel(input: {
  readonly sourceTool: AgentDefinitionImportSource
  readonly sourceField: string
  readonly value: string
  readonly models?: readonly string[]
  readonly resolveModel?: AgentDefinitionModelResolver
}) {
  const { sourceField, value } = input
  if (value.toLowerCase() === 'inherit') {
    const inherited: ModelMapping = {
      field: {
        sourceField,
        disposition: 'mapped',
        detail: 'inherit: the model is left out, so the Session that uses this role keeps its own.',
        sourceValue: value,
      },
    }
    return inherited
  }
  const { text, variant } = splitModelSuffix(value)
  if (input.models?.includes(text)) {
    return resolvedModel({
      sourceField,
      sourceValue: value,
      model: text,
      detail: 'Mapped directly.',
      variant,
    })
  }
  if (!input.resolveModel) {
    return text.includes('/') && !input.models
      ? resolvedModel({
          sourceField,
          sourceValue: value,
          model: text,
          detail: 'Mapped directly; the model catalog did not load, so it is not checked.',
          variant,
        })
      : droppedModel(
          sourceField,
          value,
          'The model catalog did not load, so the model is left out; choose a provider/model after import.',
        )
  }
  const resolution = input.resolveModel({
    text,
    preferredProviders: NATIVE_PROVIDERS[input.sourceTool],
  })
  if (resolution.status === 'unresolved') {
    return droppedModel(
      sourceField,
      value,
      `Pi found no single model for ${JSON.stringify(text)}, so the model is left out and the Session's model is used: ${resolution.detail}`,
    )
  }
  return resolvedModel({
    sourceField,
    sourceValue: value,
    model: resolution.model,
    detail: `Resolved by Pi's model matching to ${resolution.model}.`,
    variant,
  })
}
