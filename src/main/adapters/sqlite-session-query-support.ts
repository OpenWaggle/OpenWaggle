import { Schema } from '@shared/schema'
import { Option } from 'effect'
import { sessionHostRefusal } from '@shared/domain/session-host-refusals'
import type { LocalSessionProfileAuthority } from '@shared/types/local-session-profile'
import type { DelegationState } from '@shared/types/session-collaboration'
import { THINKING_LEVELS } from '@shared/types/settings'
import { isRecord } from '@shared/utils/validation'
import type {
  SessionQueryOutcome,
  SessionQueryRequest,
  SessionQueryResponse,
  SessionQuerySummary,
} from '@shared/types/session-query'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'

const NO_AUTHORIZED_PROJECT = '__no_authorized_project__'
const NO_AUTHORIZED_SESSION = '__no_authorized_session__'
const NO_AUTHORIZED_HIVE = '__no_authorized_hive__'

export interface SessionQuerySummaryRow {
  readonly session_id: string
  readonly title: string
  readonly project_path: string | null
  readonly archived: number
  readonly created_at: number
  readonly updated_at: number
  readonly parent_session_id: string | null
  readonly hive_root_session_id: string | null
  /** `session_spawn_lineage.depth`; null for a root or for historical lineage. */
  readonly spawn_depth?: number | null
  readonly direct_worker_count: number
  readonly profile_json: string | null
  readonly legacy_agent_definition_name?: string | null
  readonly historical_lineage?: number | null
  readonly delegation_id: string | null
  readonly delegation_state: DelegationState | null
}

export function sessionQueryResponse(request: SessionQueryRequest, outcome: SessionQueryOutcome) {
  const response: SessionQueryResponse = {
    contractVersion: SESSION_QUERY_CONTRACT_VERSION,
    requestId: request.requestId,
    outcome,
  }
  return response
}

export function parseSessionJson(value: string) {
  const parsed: unknown = JSON.parse(value)
  return parsed
}

/** A stored execution profile as a record; a missing or unreadable one reads as none. */
function executionProfile(profileJson: string | null) {
  if (!profileJson) return undefined
  try {
    const profile = parseSessionJson(profileJson)
    return isRecord(profile) ? profile : undefined
  } catch {
    return undefined
  }
}

function agentDefinitionName(profileJson: string | null) {
  const name = executionProfile(profileJson)?.agentDefinitionName
  return typeof name === 'string' ? name : undefined
}

/**
 * The Session's model and thinking level from its execution profile, for `read` and `status`
 * (#443). A Session without a profile, or with a value the Host does not know, reports neither.
 */
export function sessionSettingsFields(profileJson: string | null) {
  const profile = executionProfile(profileJson)
  const model = profile?.modelId
  const thinkingLevel = THINKING_LEVELS.find((level) => level === profile?.thinkingLevel)
  return {
    ...(typeof model === 'string' && model.length > 0 ? { model } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
  }
}

/** A root is at depth 0; a Worker spawned before Session Host lineage has no recorded depth. */
function hiveDepth(row: SessionQuerySummaryRow, worker: boolean) {
  if (typeof row.spawn_depth === 'number') return { depth: row.spawn_depth }
  return worker ? {} : { depth: 0 }
}

export function sessionQuerySummary(row: SessionQuerySummaryRow) {
  const worker = row.parent_session_id !== null
  const queen = !worker && row.direct_worker_count > 0
  const definitionName =
    agentDefinitionName(row.profile_json) ?? row.legacy_agent_definition_name ?? undefined
  const summary: SessionQuerySummary = {
    sessionId: row.session_id,
    title: row.title,
    projectPath: row.project_path,
    archived: row.archived === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lineageRole: worker ? 'worker' : queen ? 'queen' : 'independent',
    ...(row.parent_session_id ? { parentSessionId: row.parent_session_id } : {}),
    ...(row.hive_root_session_id ? { hiveRootSessionId: row.hive_root_session_id } : {}),
    ...hiveDepth(row, worker),
    directWorkerCount: row.direct_worker_count,
    ...(definitionName ? { agentDefinitionName: definitionName } : {}),
    ...(row.delegation_id ? { delegationId: row.delegation_id } : {}),
    ...(isDelegationState(row.delegation_state) ? { delegationState: row.delegation_state } : {}),
    ...(row.historical_lineage ? { historical: true } : {}),
  }
  return summary
}

function isDelegationState(
  value: string | null,
): value is NonNullable<SessionQuerySummary['delegationState']> {
  return (
    value === 'working' ||
    value === 'waiting' ||
    value === 'needs_attention' ||
    value === 'ready_for_review' ||
    value === 'revision_requested' ||
    value === 'accepted' ||
    value === 'cancelled'
  )
}

export function authorizedSessionScope(authority: LocalSessionProfileAuthority | undefined) {
  return {
    all: authority === undefined || authority.scope.all === true ? 1 : 0,
    projectPaths: authority?.scope.projectPaths?.length
      ? [...authority.scope.projectPaths]
      : [NO_AUTHORIZED_PROJECT],
    sessionIds: authority?.scope.sessionIds?.length
      ? [...authority.scope.sessionIds]
      : [NO_AUTHORIZED_SESSION],
    hiveRootSessionIds: authority?.scope.hiveRootSessionIds?.length
      ? [...authority.scope.hiveRootSessionIds]
      : [NO_AUTHORIZED_HIVE],
  }
}

/** A page cursor as the query that issued it wrote it; `invalid` when it is not that shape. */
export function decodeSessionQueryCursor<A, I>(
  cursor: string | undefined,
  schema: Schema.Codec<A, I>,
) {
  if (!cursor) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    const result: A | null | 'invalid' = 'invalid'
    return result
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    const result: A | null | 'invalid' = 'invalid'
    return result
  }
  const result: A | null | 'invalid' = Option.getOrElse(
    Schema.decodeUnknownOption(schema)(parsed),
    () => 'invalid' as const,
  )
  return result
}

export function encodeSessionQueryCursor(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

export function invalidSessionQueryCursor(request: SessionQueryRequest) {
  return sessionQueryResponse(request, {
    operation: request.query.operation,
    error: {
      ...sessionHostRefusal('invalid_cursor'),
      message: 'The Session query cursor is invalid.',
    },
  })
}
