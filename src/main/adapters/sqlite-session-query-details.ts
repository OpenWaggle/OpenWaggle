import type * as SqlClient from 'effect/sql/SqlClient'
import { sessionHostRefusal } from '@shared/domain/session-host-refusals'
import type { LocalSessionProfileAuthority } from '@shared/types/local-session-profile'
import { isFollowUpQueuePauseReason } from '@shared/types/session-control-queue'
import type { SessionQueryRequest } from '@shared/types/session-query'
import { returnedSteerProvenance } from '@shared/utils/returned-steer-provenance'
import * as Effect from 'effect/Effect'
import { runStarterOf } from '../domain/session-control/run-starter'
import { listFollowUpEditHeldSessions } from './sqlite-follow-up-edit-holds'
import {
  followUpDeliveryView,
  followUpIntentView,
  type StoredFollowUpAttentionReason,
} from './sqlite-session-follow-up-view'
import {
  parseSessionJson,
  type SessionQuerySummaryRow,
  sessionQueryResponse,
  sessionQuerySummary,
  sessionSettingsFields,
} from './sqlite-session-query-support'
import { type QueueListEditContext, queueListEditFields } from './sqlite-session-queue-edit-fields'
import { queueListSources } from './sqlite-session-queue-sources'
import type { WorkspaceResourceKind } from '@shared/types/workspace-resource'

/** The active Run's caller columns, read from its stored intent. */
interface ActiveRunStarterRow {
  readonly active_run_id: string | null
  readonly active_run_status: string | null
  readonly active_run_caller_id: string | null
  readonly active_run_author_caller_id: string | null
  readonly active_run_hive_wake: number | null
}

/** Who started the active Run (#667), so a parent sees the person is working with a Worker. */
function activeRunStartedBy(row: ActiveRunStarterRow) {
  if (row.active_run_id === null || row.active_run_status === null) return {}
  return {
    activeRunStartedBy: runStarterOf({
      callerId: row.active_run_caller_id,
      authorCallerId: row.active_run_author_caller_id,
      hiveWake: row.active_run_hive_wake === 1,
    }),
  }
}

export function readSession(sql: SqlClient.SqlClient, request: SessionQueryRequest) {
  const sessionId = 'sessionId' in request.query ? request.query.sessionId : ''
  return Effect.gen(function* () {
    const rows = yield* sql<
      SessionQuerySummaryRow & {
        workspace_id: string
        workspace_kind: WorkspaceResourceKind
        working_path: string
        lifecycle_state: string
        state_revision: number
        active_run_id: string | null
        active_run_status: string | null
        queue_state: 'running' | 'paused'
        queue_revision: number
        pending_follow_up_count: number
      } & ActiveRunStarterRow & {
          current_specification_revision: number | null
          latest_submission_revision: number
        }
    >`
      SELECT
        sessions.id AS session_id, sessions.title, sessions.project_path, sessions.archived,
        sessions.created_at, sessions.updated_at,
        COALESCE(session_spawn_lineage.parent_session_id, legacy_lineage.parent_session_id)
          AS parent_session_id,
        session_spawn_lineage.hive_root_session_id,
        session_spawn_lineage.depth AS spawn_depth,
        ((SELECT COUNT(*) FROM session_spawn_lineage AS direct_lineage
          WHERE direct_lineage.parent_session_id = sessions.id)
         + (SELECT COUNT(*) FROM session_lineage AS historical_lineage
          WHERE historical_lineage.parent_session_id = sessions.id
            AND NOT EXISTS (SELECT 1 FROM session_spawn_lineage AS live_lineage
              WHERE live_lineage.child_session_id = historical_lineage.session_id)))
          AS direct_worker_count,
        session_execution_profiles.profile_json,
        legacy_lineage.agent_definition_name AS legacy_agent_definition_name,
        (legacy_lineage.session_id IS NOT NULL
          AND session_spawn_lineage.child_session_id IS NULL) AS historical_lineage,
        delegation_contracts.id AS delegation_id,
        COALESCE(delegation_contracts.state, legacy_lineage.delegation_state)
          AS delegation_state,
        delegation_contracts.current_specification_revision,
        COALESCE((SELECT MAX(delegation_submissions.revision)
          FROM delegation_submissions
          WHERE delegation_submissions.delegation_id = delegation_contracts.id), 0)
          AS latest_submission_revision,
        session_control_states.state_revision,
        session_control_states.active_run_id,
        active_session_run.status AS active_run_status,
        json_extract(active_session_run.intent_json, '$.callerId') AS active_run_caller_id,
        json_extract(active_session_run.intent_json, '$.authorCallerId')
          AS active_run_author_caller_id,
        json_extract(active_session_run.intent_json, '$.hiveWake') AS active_run_hive_wake,
        session_control_states.queue_state,
        session_control_states.queue_revision,
        (SELECT COUNT(*) FROM session_follow_ups
          WHERE session_follow_ups.session_id = sessions.id) AS pending_follow_up_count,
        workspace_resources.id AS workspace_id,
        workspace_resources.kind AS workspace_kind,
        workspace_resources.working_path,
        workspace_resources.lifecycle_state
      FROM sessions
      JOIN session_workspace_bindings ON session_workspace_bindings.session_id = sessions.id
      JOIN workspace_resources ON workspace_resources.id = session_workspace_bindings.workspace_id
      LEFT JOIN session_spawn_lineage ON session_spawn_lineage.child_session_id = sessions.id
      LEFT JOIN session_lineage AS legacy_lineage ON legacy_lineage.session_id = sessions.id
      LEFT JOIN session_execution_profiles ON session_execution_profiles.session_id = sessions.id
      LEFT JOIN delegation_contracts ON delegation_contracts.child_session_id = sessions.id
      JOIN session_control_states ON session_control_states.session_id = sessions.id
      LEFT JOIN session_runs AS active_session_run
        ON active_session_run.id = session_control_states.active_run_id
      WHERE sessions.id = ${sessionId}
      LIMIT 1
    `
    const row = rows[0]
    if (!row) {
      return sessionQueryResponse(request, {
        operation: request.query.operation,
        error: { ...sessionHostRefusal('session_not_found'), message: 'Session not found.' },
      })
    }
    return sessionQueryResponse(request, {
      operation: 'read',
      session: sessionQuerySummary(row),
      ...sessionSettingsFields(row.profile_json),
      workspace: {
        workspaceId: row.workspace_id,
        kind: row.workspace_kind,
        workingPath: row.working_path,
        lifecycleState: row.lifecycle_state,
      },
      runtime: {
        stateRevision: row.state_revision,
        activeRunId: row.active_run_id,
        ...(row.active_run_status ? { activeRunStatus: row.active_run_status } : {}),
        ...activeRunStartedBy(row),
      },
      queue: {
        state: row.queue_state,
        revision: row.queue_revision,
        pendingCount: row.pending_follow_up_count,
      },
      ...(row.delegation_id && row.delegation_state && row.current_specification_revision
        ? {
            delegation: {
              delegationId: row.delegation_id,
              state: row.delegation_state,
              currentSpecificationRevision: row.current_specification_revision,
              latestSubmissionRevision: row.latest_submission_revision,
            },
          }
        : {}),
    })
  })
}

/** Only a paused queue has a reason; a reason the Host does not know is not reported. */
function queuePauseReason(row: {
  readonly queue_state: 'running' | 'paused'
  readonly queue_pause_reason: string | null
}) {
  return row.queue_state === 'paused' && isFollowUpQueuePauseReason(row.queue_pause_reason)
    ? { queuePauseReason: row.queue_pause_reason }
    : {}
}

export function readStatus(sql: SqlClient.SqlClient, request: SessionQueryRequest) {
  if (request.query.operation !== 'status') throw new Error('Expected status query.')
  const query = request.query
  return Effect.gen(function* () {
    const rows = yield* sql<
      {
        state_revision: number
        queue_state: 'running' | 'paused'
        queue_pause_reason: string | null
        queue_revision: number
        active_run_id: string | null
        active_run_status: string | null
        pending_follow_up_count: number
        profile_json: string | null
      } & ActiveRunStarterRow
    >`
      SELECT
        session_control_states.state_revision,
        session_control_states.queue_state,
        session_control_states.queue_pause_reason,
        session_control_states.queue_revision,
        session_control_states.active_run_id,
        session_runs.status AS active_run_status,
        json_extract(session_runs.intent_json, '$.callerId') AS active_run_caller_id,
        json_extract(session_runs.intent_json, '$.authorCallerId') AS active_run_author_caller_id,
        json_extract(session_runs.intent_json, '$.hiveWake') AS active_run_hive_wake,
        (SELECT COUNT(*) FROM session_follow_ups
          WHERE session_follow_ups.session_id = session_control_states.session_id)
          AS pending_follow_up_count,
        session_execution_profiles.profile_json
      FROM session_control_states
      LEFT JOIN session_runs ON session_runs.id = session_control_states.active_run_id
      LEFT JOIN session_execution_profiles
        ON session_execution_profiles.session_id = session_control_states.session_id
      WHERE session_control_states.session_id = ${query.sessionId}
      LIMIT 1
    `
    const row = rows[0]
    if (!row) {
      return sessionQueryResponse(request, {
        operation: 'status',
        error: { ...sessionHostRefusal('session_not_found'), message: 'Session not found.' },
      })
    }
    const followUpEditHeldAt = (yield* listFollowUpEditHeldSessions(sql)).get(query.sessionId)
    return sessionQueryResponse(request, {
      operation: 'status',
      sessionId: query.sessionId,
      stateRevision: row.state_revision,
      queueState: row.queue_state,
      ...queuePauseReason(row),
      queueRevision: row.queue_revision,
      activeRunId: row.active_run_id,
      ...(row.active_run_status ? { activeRunStatus: row.active_run_status } : {}),
      ...activeRunStartedBy(row),
      pendingFollowUpCount: row.pending_follow_up_count,
      ...(followUpEditHeldAt === undefined ? {} : { followUpEditHeldAt }),
      ...sessionSettingsFields(row.profile_json),
    })
  })
}

export function readQueue(
  sql: SqlClient.SqlClient,
  request: SessionQueryRequest,
  editContext: QueueListEditContext & {
    /** The querying profile or Session agent's authority; absent for the desktop user. */
    readonly authority?: LocalSessionProfileAuthority
  } = { callerId: undefined, desktopUser: false },
) {
  if (request.query.operation !== 'queue-list') throw new Error('Expected queue-list query.')
  const query = request.query
  return sql.withTransaction(
    Effect.gen(function* () {
      const states = yield* sql<{
        queue_state: 'running' | 'paused'
        queue_pause_reason: string | null
        queue_revision: number
        active_run_id: string | null
      }>`
        SELECT queue_state, queue_pause_reason, queue_revision, active_run_id
        FROM session_control_states
        WHERE session_id = ${query.sessionId} LIMIT 1
      `
      const state = states[0]
      if (!state) {
        return sessionQueryResponse(request, {
          operation: 'queue-list',
          error: { ...sessionHostRefusal('session_not_found'), message: 'Session not found.' },
        })
      }
      const rows = yield* sql<{
        id: string
        position: number
        delivery_state: 'pending' | 'needs_attention'
        attention_reason: StoredFollowUpAttentionReason | null
        intent_json: string
        created_at: number
      }>`
        SELECT id, position, delivery_state, attention_reason, intent_json, created_at
        FROM session_follow_ups
        WHERE session_id = ${query.sessionId}
        ORDER BY position, id
      `
      const editFields = yield* queueListEditFields(sql, {
        sessionId: query.sessionId,
        includeBodies: query.includeBodies === true,
        rows,
        context: editContext,
      })
      const sources = yield* queueListSources(sql, {
        rows,
        desktopUser: editContext.desktopUser,
        ...(editContext.authority ? { authority: editContext.authority } : {}),
      })
      return sessionQueryResponse(request, {
        operation: 'queue-list',
        sessionId: query.sessionId,
        queueState: state.queue_state,
        ...queuePauseReason(state),
        queueRevision: state.queue_revision,
        activeRunId: state.active_run_id,
        items: rows.map((row) => ({
          ...returnedSteerProvenance(parseSessionJson(row.intent_json)),
          followUpId: row.id,
          position: row.position,
          createdAt: row.created_at,
          ...followUpDeliveryView(row),
          ...(query.includeBodies ? { intent: followUpIntentView(row.intent_json) } : {}),
          ...sources.get(row.id),
          editable: false,
          ...editFields.get(row.id),
        })),
        omittedBodyCount: query.includeBodies ? 0 : rows.length,
      })
    }),
  )
}
