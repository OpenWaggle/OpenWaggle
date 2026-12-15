import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import {
  durableSessionRunId,
  requestedWaggleRunId,
  sessionAgentCallerId,
} from '../domain/session-control/root-session-project-reach'

interface RunOnResult {
  readonly delegationId: string
  readonly workerSessionId: string
  readonly runId: string
}

/** The Run is the Worker's current one, still starting or active. */
function currentRunSql(sql: SqlClient.SqlClient, input: RunOnResult) {
  return sql`(
    runs.status IN (${'starting'}, ${'active'})
    AND runs.id = (
      SELECT latest.id FROM session_runs AS latest
      WHERE latest.session_id = ${input.workerSessionId}
      ORDER BY latest.created_at DESC, latest.id DESC LIMIT 1
    )
  )`
}

/**
 * The Run started no earlier than the Delegation's latest result, and no result came from it yet.
 * Identity, not only time, decides "from it": a Run may start in the millisecond the previous
 * Run's result was stored. A Waggle the Run requested acts in it.
 */
function runAfterResultSql(sql: SqlClient.SqlClient, input: RunOnResult) {
  const runId = durableSessionRunId(input.runId)
  const classicAgent = sessionAgentCallerId(input.workerSessionId, runId)
  const waggleAgent = sessionAgentCallerId(input.workerSessionId, requestedWaggleRunId(runId))
  return sql`(
    runs.created_at >= COALESCE((
      SELECT MAX(submissions.created_at) FROM delegation_submissions AS submissions
      WHERE submissions.delegation_id = ${input.delegationId}
    ), 0)
    AND NOT EXISTS (
      SELECT 1 FROM delegation_submissions AS own
      WHERE own.delegation_id = ${input.delegationId}
        AND (
          own.source_run_id = ${runId}
          OR own.submitted_by IN (${classicAgent}, ${waggleAgent})
        )
    )
  )`
}

/**
 * Whether Worker Run `runId` may replace its Delegation's unreviewed result: it is a Hive wake
 * (the Worker's own Workers reported) that started no earlier than that result, and no result
 * came from it yet. A nested Queen's first "still waiting" answer must not be the last its parent
 * hears.
 *
 * `whileActive` is a submission from inside the Run: the Run must be the Worker's current one,
 * and it may replace any result. Otherwise the Run's reply is captured at settlement, and it
 * replaces only a result the Host captured the same way: a reply such as "my result is already
 * submitted" must not bury a result the Worker submitted with its evidence.
 */
export function wakeMayReplaceResult(
  sql: SqlClient.SqlClient,
  input: RunOnResult & { readonly whileActive: boolean },
) {
  const runId = durableSessionRunId(input.runId)
  return sql<{ readonly replaces: number }>`
    SELECT EXISTS (
      SELECT 1 FROM session_runs AS runs
      WHERE runs.id = ${runId}
        AND runs.session_id = ${input.workerSessionId}
        AND json_extract(runs.intent_json, '$.hiveWake') = 1
        AND (${input.whileActive ? 0 : 1} = 1 OR ${currentRunSql(sql, input)})
        AND (${input.whileActive ? 1 : 0} = 1 OR (
          SELECT latest.provenance FROM delegation_submissions AS latest
          WHERE latest.delegation_id = ${input.delegationId}
          ORDER BY latest.revision DESC LIMIT 1
        ) = ${'host-captured'})
        AND ${runAfterResultSql(sql, input)}
    ) AS replaces
  `.pipe(Effect.map((rows) => rows[0]?.replaces === 1))
}

/**
 * Whether Worker Run `runId`, which its parent's agent sent as new work on top of a result the
 * parent has not reviewed, may submit the next revision from inside the Run (ADR 0030, amended
 * 2026-12-14). The parent sent the Run (the intent's author is `session-agent:<parent>:<run>`
 * and it is not a Hive wake, as `parentSentRunSql` reads it), it is the Worker's current Run, it
 * started after the latest result, and it has not submitted yet. Only an explicit submission
 * counts: the Run's reply reaches the parent as an update and never becomes a result. Before,
 * the Host refused the submission (`delegation_not_contributable`) while the Hive tool told the
 * Worker it could submit, and the Worker's work never became a revision (PR #618 Hive).
 */
export function parentWorkMaySubmit(
  sql: SqlClient.SqlClient,
  input: RunOnResult & { readonly parentSessionId: string },
) {
  const runId = durableSessionRunId(input.runId)
  const parentAgent = `session-agent:${input.parentSessionId}:`
  return sql<{ readonly submits: number }>`
    SELECT EXISTS (
      SELECT 1 FROM session_runs AS runs
      WHERE runs.id = ${runId}
        AND runs.session_id = ${input.workerSessionId}
        AND COALESCE(json_extract(runs.intent_json, '$.hiveWake'), 0) != 1
        AND substr(
          COALESCE(
            json_extract(runs.intent_json, '$.authorCallerId'),
            json_extract(runs.intent_json, '$.callerId'),
            ''
          ),
          1,
          ${parentAgent.length}
        ) = ${parentAgent}
        AND ${currentRunSql(sql, input)}
        AND ${runAfterResultSql(sql, input)}
    ) AS submits
  `.pipe(Effect.map((rows) => rows[0]?.submits === 1))
}
