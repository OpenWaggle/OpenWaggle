import type { AgentDefinitionImportFieldPlan } from '@shared/types/agent-definition-management'
import { isRecord } from '@shared/utils/validation'
import { isAllToolsEntry, translateImportedToolName } from './agent-definition-import-tool-names'
import {
  type ImportToolContext,
  type ImportToolRestriction,
  translateDeniedTools,
} from './agent-definition-import-tools'

/**
 * OpenCode's permission rules: V2's `permissions` list (`{ action, resource, effect }`) and V1's
 * `permission` map (`edit: deny`, `bash: { "git *": allow, "*": ask }`). An allow rule adds
 * nothing, since OpenWaggle never grants more than the caller has. A deny rule removes its action's
 * tools, the whole tool even when the rule names one resource. An ask rule makes the whole role ask
 * for approval. Each of those is an approximation, so the field is `incompatible`.
 */
interface PermissionRule {
  readonly action: string
  readonly anyResource: boolean
  readonly effect: string
}

/** The members of a V2 rule. */
interface PermissionRuleFields {
  readonly action?: unknown
  readonly resource?: unknown
  readonly effect?: unknown
}

/** Every rule, or undefined when one cannot be read: then nothing about them is known. */
function allOrNothing(rules: readonly (PermissionRule | undefined)[]) {
  const readable = rules.filter((rule) => rule !== undefined)
  return readable.length === rules.length ? readable : undefined
}

function v2Rule(entry: unknown) {
  if (!isRecord(entry)) return undefined
  const rule: PermissionRuleFields = entry
  if (typeof rule.action !== 'string' || typeof rule.effect !== 'string') return undefined
  const read: PermissionRule = {
    action: rule.action,
    anyResource: rule.resource === undefined || rule.resource === '*',
    effect: rule.effect,
  }
  return read
}

function v2Rules(value: unknown) {
  return Array.isArray(value) ? allOrNothing(value.map(v2Rule)) : undefined
}

function v1ActionRules(action: string, setting: unknown) {
  const rules: (PermissionRule | undefined)[] =
    typeof setting === 'string'
      ? [{ action, anyResource: true, effect: setting }]
      : isRecord(setting)
        ? Object.entries(setting).map(([resource, effect]) =>
            typeof effect === 'string'
              ? { action, anyResource: resource === '*', effect }
              : undefined,
          )
        : [undefined]
  return rules
}

function v1Rules(value: unknown) {
  if (!isRecord(value)) return undefined
  return allOrNothing(
    Object.entries(value).flatMap(([action, setting]) => v1ActionRules(action, setting)),
  )
}

function ruleSummary(rules: readonly PermissionRule[]) {
  const denied = rules.filter((rule) => rule.effect === 'deny').map((rule) => rule.action)
  const asked = rules.filter((rule) => rule.effect === 'ask').map((rule) => rule.action)
  const narrowed = rules.some((rule) => rule.effect === 'deny' && !rule.anyResource)
  return { denied: [...new Set(denied)], asked: [...new Set(asked)], narrowed }
}

function isKnownAction(context: ImportToolContext, action: string) {
  return (
    isAllToolsEntry(action) || translateImportedToolName(context.sourceTool, action) !== undefined
  )
}

function permissionDetail(input: {
  readonly denied: readonly string[]
  readonly asked: readonly string[]
  readonly narrowed: boolean
  readonly unknown: readonly string[]
}) {
  const parts = [
    input.denied.length ? `Denied ${input.denied.join(', ')}: removed from the role’s tools.` : '',
    input.narrowed ? 'A deny rule for some resources removes the whole tool.' : '',
    input.asked.length
      ? `Asks before ${input.asked.join(', ')}: the whole role asks for approval.`
      : '',
    input.unknown.length ? `OpenWaggle has no tool for ${input.unknown.join(', ')}.` : '',
  ].filter(Boolean)
  return parts.length ? parts.join(' ') : 'Only allow rules, which add nothing in OpenWaggle.'
}

/** OpenCode's permission rules: V2 `permissions` lists and V1 `permission` maps. */
export interface ImportPermissionFields {
  readonly permissions?: unknown
  readonly permission?: unknown
}

export function readImportPermissionRules(
  context: ImportToolContext,
  metadata: ImportPermissionFields,
  fields: AgentDefinitionImportFieldPlan[],
) {
  return (['permissions', 'permission'] as const).flatMap((key) => {
    const value = metadata[key]
    if (value === undefined) return []
    const rules = key === 'permissions' ? v2Rules(value) : v1Rules(value)
    if (!rules) {
      // An unreadable rule may deny anything, so the role keeps no tools.
      fields.push({
        sourceField: key,
        disposition: 'incompatible',
        detail: 'A permission rule could not be read, so the role gets no tools.',
        sourceValue: value,
      })
      const denyAll: ImportToolRestriction = { denied: translateDeniedTools(context, ['*']) }
      return [denyAll]
    }
    const { denied, asked, narrowed } = ruleSummary(rules)
    const unknown = [...denied, ...asked].filter((action) => !isKnownAction(context, action))
    const exact = asked.length === 0 && !narrowed && unknown.length === 0
    fields.push({
      sourceField: key,
      disposition: exact ? 'mapped' : 'incompatible',
      detail: permissionDetail({ denied, asked, narrowed, unknown }),
      sourceValue: value,
    })
    const restriction: ImportToolRestriction = {
      denied: translateDeniedTools(context, denied),
      ask: asked.length > 0,
    }
    return [restriction]
  })
}
