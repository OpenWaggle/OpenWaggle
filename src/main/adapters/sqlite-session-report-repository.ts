import * as SqlClient from 'effect/sql/SqlClient'
import { canonicalJson } from '@shared/canonical-json'
import {
  type SessionHostRefusalCode,
  sessionHostRefusal,
} from '@shared/domain/session-host-refusals'
import { SessionId } from '@shared/types/brand'
import {
  SESSION_CONTROL_CONTRACT_VERSION,
  type SessionControlMutationOutcome,
} from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { resolveReportTargets } from '../domain/session-control/report-target-resolution'
import { SessionControlRepositoryError } from '../errors'
import {
  type ExecuteSessionReportInput,
  SessionReportRepository,
} from '../ports/session-report-repository'
import { openHelpRequestFields } from './sqlite-report-open-help-requests'
import {
  evaluateReportWakePolicy,
  selectImmediateReportWakeTargets,
  selectSessionPiFileForWake,
} from './sqlite-report-wake-policy'
import { decodeStoredSessionControlMutationOutcome } from './sqlite-session-control-outcome-decoder'
import {
  listPendingReports,
  markReportsDelivered,
  observeReportWaitCondition,
} from './sqlite-session-report-delivery'
import { namesUnknownReportTarget } from './sqlite-session-report-target-existence'
import {
  loadAuthorizedReportCandidates,
  type ReportSourceRow,
} from './sqlite-session-report-targets'
import {
  reportSourceRunId,
  resolveReportCorrelationId,
  sourceRunAuthorized,
} from './sqlite-session-report-validation'

interface ReplayRow {
  readonly request_json: string
  readonly outcome_json: string | null
  readonly status: string
}

function reportError(operation: string, cause: unknown) {
  return new SessionControlRepositoryError({ operation, cause })
}

function response(
  input: ExecuteSessionReportInput,
  replayed: boolean,
  outcome: SessionControlMutationOutcome,
) {
  return {
    contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
    requestId: input.request.requestId,
    idempotencyKey: input.request.idempotencyKey,
    replayed,
    outcome,
  } as const
}

function reportScope(input: ExecuteSessionReportInput) {
  return `source:${input.request.command.sessionId}`
}

function brandedReportTarget(target: ExecuteSessionReportInput['request']['command']['target']) {
  if (target.type === 'session') {
    return { type: target.type, sessionId: SessionId(target.sessionId) } as const
  }
  if (target.type === 'sessions') {
    return { type: target.type, sessionIds: target.sessionIds.map(SessionId) } as const
  }
  return target
}

function findReplay(
  sql: SqlClient.SqlClient,
  input: ExecuteSessionReportInput,
  requestJson: string,
) {
  return Effect.gen(function* () {
    const rows = yield* sql<ReplayRow>`
      SELECT request_json, outcome_json, status
      FROM session_operations
      WHERE caller_id = ${input.callerId}
        AND operation = ${'report'}
        AND target_scope = ${reportScope(input)}
        AND idempotency_key = ${input.request.idempotencyKey}
      LIMIT 1
    `
    const row = rows[0]
    if (!row) return undefined
    if (row.request_json !== requestJson || row.status !== 'completed' || !row.outcome_json) {
      return yield* Effect.fail(reportError('report-idempotency-conflict', { row }))
    }
    return response(input, true, decodeStoredSessionControlMutationOutcome(row.outcome_json))
  })
}

function storeOutcome(
  sql: SqlClient.SqlClient,
  input: ExecuteSessionReportInput,
  requestJson: string,
  outcome: SessionControlMutationOutcome,
) {
  return sql`
    INSERT INTO session_operations (
      caller_id, operation, target_scope, idempotency_key, request_json,
      status, outcome_json, created_at, updated_at
    ) VALUES (
      ${input.callerId}, ${'report'}, ${reportScope(input)}, ${input.request.idempotencyKey},
      ${requestJson}, ${'completed'}, ${JSON.stringify(outcome)}, ${input.now}, ${input.now}
    )
  `
}

function rejectReport(
  sql: SqlClient.SqlClient,
  input: ExecuteSessionReportInput,
  requestJson: string,
  sessionId: string,
  code: SessionHostRefusalCode,
  message?: string,
) {
  return Effect.gen(function* () {
    const outcome = {
      operation: 'report',
      effect: 'rejected',
      sessionId,
      ...sessionHostRefusal(code),
      ...(message ? { message } : {}),
    } as const
    yield* storeOutcome(sql, input, requestJson, outcome)
    return response(input, false, outcome)
  })
}

function loadReportSource(sql: SqlClient.SqlClient, sessionId: string) {
  return sql<ReportSourceRow>`
    SELECT sessions.id AS session_id, session_spawn_lineage.parent_session_id, session_spawn_lineage.hive_root_session_id
    FROM sessions
    LEFT JOIN session_spawn_lineage ON session_spawn_lineage.child_session_id = sessions.id
    WHERE sessions.id = ${sessionId} LIMIT 1
  `.pipe(Effect.map((rows) => rows[0]))
}

function persistAcceptedReport(
  sql: SqlClient.SqlClient,
  input: ExecuteSessionReportInput,
  requestJson: string,
  params: {
    readonly source: ReportSourceRow
    readonly targetIds: readonly string[]
    readonly correlationId: string
    readonly wake: boolean
    readonly idleAncestorNote?: string
  },
) {
  return Effect.gen(function* () {
    const replyTo = input.request.command.input.replyToReportId
    yield* sql`
      INSERT INTO cross_session_reports (
        id, correlation_id, reply_to_report_id, source_session_id, source_run_id,
        authored_by, content, request_reply, wake, created_at
      ) VALUES (
        ${input.reportId}, ${params.correlationId}, ${replyTo ?? null}, ${params.source.session_id},
        ${reportSourceRunId(input)}, ${input.callerId},
        ${input.request.command.input.text},
        ${input.request.command.input.requestReply ? 1 : 0},
        ${params.wake ? 1 : 0}, ${input.now}
      )
    `
    for (const targetSessionId of params.targetIds) {
      yield* sql`
        INSERT INTO cross_session_report_deliveries (
          report_id, target_session_id, status, created_at, may_wake
        ) VALUES (${input.reportId}, ${targetSessionId}, ${'pending'}, ${input.now}, ${1})
      `
    }
    const helpRequestFields = yield* openHelpRequestFields(sql, {
      sourceSessionId: params.source.session_id,
      targetSessionIds: params.targetIds,
    })
    const note = 'note' in helpRequestFields ? helpRequestFields.note : params.idleAncestorNote
    const outcome = {
      operation: 'report' as const,
      effect: 'accepted-report' as const,
      sessionId: params.source.session_id,
      reportId: input.reportId,
      correlationId: params.correlationId,
      targetSessionIds: params.targetIds,
      deliveryStates: params.targetIds.map((sessionId) => ({
        sessionId,
        status: 'pending' as const,
      })),
      ...(helpRequestFields.openHelpRequests
        ? { openHelpRequests: helpRequestFields.openHelpRequests }
        : {}),
      ...(note ? { note } : {}),
    }
    yield* storeOutcome(sql, input, requestJson, outcome)
    return response(input, false, outcome)
  })
}

function executeReport(sql: SqlClient.SqlClient, input: ExecuteSessionReportInput) {
  const requestJson = canonicalJson(input.request.command)
  const reject = (sessionId: string, code: Parameters<typeof rejectReport>[4], message?: string) =>
    rejectReport(sql, input, requestJson, sessionId, code, message)

  return sql.withTransaction(
    Effect.gen(function* () {
      const replay = yield* findReplay(sql, input, requestJson)
      if (replay) return replay
      const source = yield* loadReportSource(sql, input.request.command.sessionId)
      if (!source) return yield* reject(input.request.command.sessionId, 'source_not_found')
      if (input.request.command.input.text.trim().length === 0) {
        return yield* reject(source.session_id, 'report_empty')
      }
      if (yield* namesUnknownReportTarget(sql, input.request.command.target)) {
        return yield* reject(source.session_id, 'session_not_found')
      }
      const authorizedCandidates = yield* loadAuthorizedReportCandidates(sql, {
        source,
        target: input.request.command.target,
        ...(input.authority ? { authority: input.authority } : {}),
      })
      const resolution = resolveReportTargets({
        selector: brandedReportTarget(input.request.command.target),
        source: {
          sessionId: SessionId(source.session_id),
          parentSessionId: source.parent_session_id ? SessionId(source.parent_session_id) : null,
          queenSessionId: source.hive_root_session_id
            ? SessionId(source.hive_root_session_id)
            : null,
        },
        authorizedCandidates,
      })
      if (!resolution.resolved) return yield* reject(source.session_id, resolution.code)
      if (!(yield* sourceRunAuthorized(sql, input, source.session_id))) {
        return yield* reject(source.session_id, 'source_run_not_authorized')
      }
      const targetIds = resolution.targetSessionIds.map(String)
      if (targetIds.some((id) => !authorizedCandidates.some((row) => row.sessionId === id))) {
        return yield* reject(source.session_id, 'target_not_authorized')
      }
      const correlation = yield* resolveReportCorrelationId(sql, input, targetIds)
      if (!correlation.valid) return yield* reject(source.session_id, 'reply_target_mismatch')
      const wakePolicy = yield* evaluateReportWakePolicy(sql, {
        source,
        targetSessionIds: targetIds,
        explicitWake: input.request.command.input.wake === true,
        requestReply: input.request.command.input.requestReply,
      })
      if (wakePolicy.refused) {
        return yield* reject(source.session_id, 'report_wake_requires_ancestor', wakePolicy.message)
      }
      return yield* persistAcceptedReport(sql, input, requestJson, {
        source,
        targetIds,
        correlationId: correlation.correlationId,
        wake: wakePolicy.wake,
        ...(wakePolicy.idleAncestorNote ? { idleAncestorNote: wakePolicy.idleAncestorNote } : {}),
      })
    }),
  )
}

export const SqliteSessionReportRepositoryLive = Layer.effect(
  SessionReportRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return SessionReportRepository.of({
      execute: (input) =>
        executeReport(sql, input).pipe(
          Effect.mapError((cause) =>
            cause instanceof SessionControlRepositoryError
              ? cause
              : reportError('execute-report', cause),
          ),
        ),
      listPending: ({ targetSessionId }) =>
        listPendingReports(sql, targetSessionId).pipe(
          Effect.mapError((cause) => reportError('list-pending-reports', cause)),
        ),
      markDelivered: (input) =>
        markReportsDelivered(sql, input).pipe(
          Effect.mapError((cause) =>
            cause instanceof SessionControlRepositoryError
              ? cause
              : reportError('mark-report-delivered', cause),
          ),
        ),
      observeWaitCondition: ({ target }) =>
        observeReportWaitCondition(sql, target).pipe(
          Effect.mapError((cause) => reportError('observe-report-wait-condition', cause)),
        ),
      listImmediateWakeTargets: ({ reportId }) =>
        selectImmediateReportWakeTargets(sql, { reportId }).pipe(
          Effect.mapError((cause) => reportError('list-immediate-wake-targets', cause)),
        ),
      sessionPiFileForWake: ({ sessionId }) =>
        selectSessionPiFileForWake(sql, { sessionId }).pipe(
          Effect.mapError((cause) => reportError('session-pi-file-for-wake', cause)),
        ),
    })
  }),
)
