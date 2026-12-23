import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import {
  localSessionAuthorityScopeSchema,
  localSessionProfileCapabilitiesSchema,
} from '@shared/schemas/local-session-profile'
import { thinkingLevelSchema } from '@shared/schemas/parallel-waggle'
import {
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SessionId,
  SupportedModelId,
} from '@shared/types/brand'
import type {
  ParallelWaggleGroupAuthority,
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
  ParallelWaggleStoredVariant,
} from '../ports/parallel-waggle-group-repository'

export interface GroupRow {
  readonly id: string
  readonly idempotency_key: string
  readonly project_path: string | null
  readonly title: string
  readonly prompt_text: string
  readonly prompt_attachment_ids_json: string
  readonly variants_json: string | null
  readonly base_ref: string | null
  readonly base_commit: string | null
  readonly workspace_mode: ParallelWaggleGroupRecord['workspace']
  readonly auto_fuse: number
  readonly fusion_model: string | null
  readonly fusion_thinking_level: string
  readonly auto_fusion_state: ParallelWaggleGroupRecord['autoFusionState']
  readonly auto_fusion_claimed_at: number | null
  readonly auto_fusion_member_id: string | null
  readonly authorization_ceiling: ParallelWaggleGroupRecord['authorizationCeiling']
  readonly authority_json: string | null
  readonly status: ParallelWaggleGroupRecord['status']
  readonly created_at: number
  readonly updated_at: number
}

export interface MemberRow {
  readonly id: string
  readonly group_id: string
  readonly session_id: string | null
  readonly command_key: string
  readonly role: ParallelWaggleMemberRecord['role']
  readonly model: string
  readonly thinking_level: string
  readonly member_index: number
  readonly workspace: ParallelWaggleMemberRecord['workspace']
  readonly fusion_mode: 'answers' | 'code' | null
  readonly fusion_source_member_ids_json: string | null
  readonly variant_label: string | null
  readonly launch_prompt: string | null
  readonly launch_attachment_ids_json: string
  readonly state: ParallelWaggleMemberRecord['state']
  readonly membership: ParallelWaggleMemberRecord['membership']
  readonly created_at: number
  readonly updated_at: number
}

const stringListSchema = Schema.Array(Schema.String)
const storedVariantsSchema = Schema.Array(
  Schema.Struct({
    label: Schema.String,
    promptText: Schema.String,
    attachmentIds: stringListSchema,
  }),
)

function parseStringList(json: string) {
  return decodeUnknownOrThrow(stringListSchema, JSON.parse(json))
}

function parseVariants(json: string | null) {
  const variants: readonly ParallelWaggleStoredVariant[] =
    json === null ? [] : decodeUnknownOrThrow(storedVariantsSchema, JSON.parse(json))
  return variants
}

const authoritySchema = Schema.Struct({
  capabilities: localSessionProfileCapabilitiesSchema,
  scope: localSessionAuthorityScopeSchema,
  workingDirectory: Schema.optionalKey(Schema.String),
})

function authorityFromRow(row: GroupRow) {
  if (row.authority_json === null) return null
  const authority: ParallelWaggleGroupAuthority = decodeUnknownOrThrow(
    authoritySchema,
    JSON.parse(row.authority_json),
  )
  return authority
}

export function encodeAuthority(authority: ParallelWaggleGroupAuthority | null) {
  return authority === null ? null : JSON.stringify(authority)
}

export function groupFromRow(row: GroupRow) {
  const variants = parseVariants(row.variants_json)
  return {
    id: ParallelWaggleGroupId(row.id),
    idempotencyKey: row.idempotency_key,
    projectPath: row.project_path,
    title: row.title,
    promptText: row.prompt_text,
    promptAttachmentIds: parseStringList(row.prompt_attachment_ids_json),
    ...(variants.length === 0 ? {} : { variants }),
    baseRef: row.base_ref,
    baseCommit: row.base_commit,
    workspace: row.workspace_mode,
    autoFuse: row.auto_fuse === 1,
    fusionModel: row.fusion_model === null ? null : SupportedModelId(row.fusion_model),
    fusionThinkingLevel: decodeUnknownOrThrow(thinkingLevelSchema, row.fusion_thinking_level),
    autoFusionState: row.auto_fusion_state,
    autoFusionClaimedAt: row.auto_fusion_claimed_at,
    autoFusionMemberId:
      row.auto_fusion_member_id === null ? null : ParallelWaggleMemberId(row.auto_fusion_member_id),
    authorizationCeiling: row.authorization_ceiling,
    authority: authorityFromRow(row),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } satisfies ParallelWaggleGroupRecord
}

export function memberFromRow(row: MemberRow) {
  return {
    id: ParallelWaggleMemberId(row.id),
    groupId: ParallelWaggleGroupId(row.group_id),
    sessionId: row.session_id === null ? null : SessionId(row.session_id),
    commandKey: row.command_key,
    role: row.role,
    model: SupportedModelId(row.model),
    thinkingLevel: decodeUnknownOrThrow(thinkingLevelSchema, row.thinking_level),
    index: row.member_index,
    workspace: row.workspace,
    fusion:
      row.fusion_mode === null
        ? null
        : {
            mode: row.fusion_mode,
            sourceMemberIds: parseStringList(row.fusion_source_member_ids_json ?? '[]').map(
              ParallelWaggleMemberId,
            ),
          },
    ...(row.variant_label === null ? {} : { variantLabel: row.variant_label }),
    launchPrompt: row.launch_prompt,
    launchAttachmentIds: parseStringList(row.launch_attachment_ids_json),
    state: row.state,
    membership: row.membership,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } satisfies ParallelWaggleMemberRecord
}

export const GROUP_COLUMNS = `id, idempotency_key, project_path, title, prompt_text,
  prompt_attachment_ids_json, variants_json, base_ref, base_commit, workspace_mode, auto_fuse,
  fusion_model, fusion_thinking_level, auto_fusion_state, auto_fusion_claimed_at,
  auto_fusion_member_id, authorization_ceiling, authority_json, status,
  created_at, updated_at`

export const MEMBER_COLUMNS = `id, group_id, session_id, command_key, role, model, thinking_level,
  member_index, workspace, fusion_mode, fusion_source_member_ids_json, variant_label, launch_prompt,
  launch_attachment_ids_json, state, membership, created_at, updated_at`

export const MEMBER_ORDER = `ORDER BY CASE role WHEN 'attempt' THEN 0 ELSE 1 END, member_index, created_at, id`
