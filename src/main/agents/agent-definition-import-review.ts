import type {
  AgentDefinitionImportFieldPlan,
  AgentDefinitionImportPlan,
} from '@shared/types/agent-definition-management'

/**
 * Source fields whose loss changes nothing a person needs to check: how the source tool shows or
 * offers the Agent in its own UI, and the Codex fields Codex itself ignores in a custom agent file
 * (developers.openai.com/codex/subagents). Every other dropped field needs review.
 */
const PRESENTATION_ONLY_FIELDS: ReadonlySet<string> = new Set([
  'color',
  'icon',
  'background',
  'is_background',
  'mode',
  'hidden',
  'target',
  'infer',
  'disable-model-invocation',
  'user-invocable',
  'metadata',
  'argument-hint',
  'handoffs',
  'nickname_candidates',
  'experimental',
  // Gemini CLI's `kind: local`; `remote` is recorded as incompatible instead.
  'kind',
  'sandbox_mode',
  'approval_policy',
  'model_provider',
  'mcp_servers',
  'model_reasoning_summary',
  'model_verbosity',
])

function fieldNeedsReview(field: AgentDefinitionImportFieldPlan) {
  if (field.disposition === 'incompatible' || field.disposition === 'user-choice') return true
  return field.disposition === 'dropped' && !PRESENTATION_ONLY_FIELDS.has(field.sourceField)
}

/**
 * Whether a person should look at an import before it is installed, and why: a blocked plan, a
 * plan that would replace a definition, and any field dropped or translated only approximately.
 */
export function importPlanReview(
  plan: Pick<AgentDefinitionImportPlan, 'status' | 'fields' | 'diagnostics'>,
) {
  const reasons = [
    ...plan.diagnostics,
    ...(plan.status === 'conflict' ? ['A definition with this name already exists here.'] : []),
    ...plan.fields.filter(fieldNeedsReview).map((field) => `${field.sourceField}: ${field.detail}`),
  ]
  return { needsReview: plan.status !== 'ready' || reasons.length > 0, reviewReasons: reasons }
}
