import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { ChangeRequestWatchRepositoryShape } from '../ports/change-request-watch-repository'
import { repositoryError, watchTableOf } from './sqlite-change-request-watch-rows'

/*
 * A Change request watch's wakes (migration 103): the record of a wake being started, which names
 * its watch and the caller it is sent as for the Run's transcript row
 * (`change_request_watch_wakes`), how it went, and whether its Session can take one now.
 */

/** How long a wake's record of its watch is kept: its Run reads it when it starts. */
const WAKE_RECORD_KEEP_MS = 7 * 24 * 60 * 60_000

type WakeStatements = Pick<
  ChangeRequestWatchRepositoryShape,
  'beginDelivery' | 'recordWakeCaller' | 'finishDelivery' | 'wakeStarted' | 'sessionActivity'
>

function recordWakeCaller(sql: SqlClient.SqlClient) {
  const record: WakeStatements['recordWakeCaller'] = (input) =>
    sql`
      UPDATE change_request_watch_wakes SET caller_id = ${input.callerId}
      WHERE idempotency_key = ${input.idempotencyKey}
    `.pipe(
      Effect.asVoid,
      Effect.mapError(repositoryError('record-change-request-watch-wake-caller')),
    )
  return record
}

/** Whether a Session can take a wake: its archive flag, active Run, queue and latest Run. */
function sessionActivity(sql: SqlClient.SqlClient) {
  return (sessionId: string) =>
    sql<{
      readonly archived: number
      readonly active_run_id: string | null
      readonly follow_up_count: number
      readonly pi_session_file: string | null
      readonly latest_run_id: string | null
      readonly latest_caller_id: string | null
      readonly latest_override: string | null
    }>`
      SELECT sessions.archived, states.active_run_id, sessions.pi_session_file,
        (SELECT COUNT(*) FROM session_follow_ups
          WHERE session_follow_ups.session_id = sessions.id) AS follow_up_count,
        latest.id AS latest_run_id,
        json_extract(latest.intent_json, '$.callerId') AS latest_caller_id,
        json_extract(latest.intent_json, '$.runAuthorizationOverride') AS latest_override
      FROM sessions
      LEFT JOIN session_control_states AS states ON states.session_id = sessions.id
      LEFT JOIN session_runs AS latest ON latest.id = (
        SELECT runs.id FROM session_runs AS runs WHERE runs.session_id = sessions.id
        ORDER BY runs.created_at DESC, runs.id DESC LIMIT 1
      )
      WHERE sessions.id = ${sessionId}
    `.pipe(
      Effect.map((rows) => {
        const row = rows[0]
        if (!row) return null
        return {
          archived: row.archived === 1,
          activeRunId: row.active_run_id,
          followUpCount: row.follow_up_count,
          piSessionFile: row.pi_session_file,
          latestRun:
            row.latest_run_id === null
              ? null
              : {
                  id: row.latest_run_id,
                  callerId: row.latest_caller_id,
                  runAuthorizationOverride: row.latest_override,
                },
        }
      }),
      Effect.mapError(repositoryError('change-request-watch-session-activity')),
    )
}

export function makeWatchWakeStatements(sql: SqlClient.SqlClient) {
  const statements: WakeStatements = {
    beginDelivery: (input) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const { table, keyColumn } = watchTableOf(input.kind)
            yield* sql`
              DELETE FROM change_request_watch_wakes
              WHERE created_at < ${input.now - WAKE_RECORD_KEEP_MS}
            `
            yield* sql`
              INSERT INTO change_request_watch_wakes (
                idempotency_key, session_id, origin_json, created_at
              ) VALUES (${input.idempotencyKey}, ${input.sessionId}, ${input.originJson},
                ${input.now})
            `
            yield* sql`
              UPDATE ${sql.literal(table)}
              SET delivering_key = ${input.idempotencyKey}, updated_at = ${input.now}
              WHERE session_id = ${input.sessionId} AND ${sql.literal(keyColumn)} = ${input.key}
            `
          }),
        )
        .pipe(Effect.mapError(repositoryError('begin-change-request-watch-wake'))),
    recordWakeCaller: recordWakeCaller(sql),
    finishDelivery: (input) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const { table, keyColumn } = watchTableOf(input.kind)
            const tableSql = sql.literal(table)
            const keySql = sql.literal(keyColumn)
            if (!input.started) {
              yield* sql`
                DELETE FROM change_request_watch_wakes
                WHERE idempotency_key = ${input.idempotencyKey}
              `
              yield* sql`
                UPDATE ${tableSql}
                SET delivering_key = NULL, updated_at = ${input.now}
                WHERE session_id = ${input.sessionId} AND ${keySql} = ${input.key}
                  AND delivering_key = ${input.idempotencyKey}
              `
              return
            }
            yield* input.ends
              ? sql`
                  DELETE FROM ${tableSql}
                  WHERE session_id = ${input.sessionId} AND ${keySql} = ${input.key}
                `
              : sql`
                  UPDATE ${tableSql}
                  SET delivering_key = NULL, pending_json = NULL, state_json = ${input.stateJson},
                    comment_only_wakes = ${input.commentOnlyWakes}, updated_at = ${input.now}
                  WHERE session_id = ${input.sessionId} AND ${keySql} = ${input.key}
                    AND delivering_key = ${input.idempotencyKey}
                `
          }),
        )
        .pipe(Effect.mapError(repositoryError('finish-change-request-watch-wake'))),
    wakeStarted: (input) =>
      sql<{ readonly found: number }>`
        SELECT EXISTS (
          SELECT 1 FROM session_runs
          JOIN change_request_watch_wakes AS wakes
            ON wakes.idempotency_key = ${input.idempotencyKey}
            AND wakes.caller_id = json_extract(session_runs.intent_json, '$.callerId')
          WHERE session_runs.session_id = ${input.sessionId}
            AND json_extract(session_runs.intent_json, '$.idempotencyKey') = ${input.idempotencyKey}
        ) AS found
      `.pipe(
        Effect.map((rows) => rows[0]?.found === 1),
        Effect.mapError(repositoryError('change-request-watch-wake-started')),
      ),
    sessionActivity: sessionActivity(sql),
  }
  return statements
}
