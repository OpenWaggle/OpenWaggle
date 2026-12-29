import type * as SqlClient from 'effect/sql/SqlClient'
import type { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { revisionFollowUpOwedSql } from './sqlite-delegation-revision-owed'

/** What settling a Worker Run reads about the Worker's Delegation. */
export interface WorkerDelegationRow {
  readonly id: string
  readonly parent_session_id: string
  readonly state: string
  readonly current_specification_revision: number
  readonly latest_submission_revision: number
  /** 1 when the Worker asked for help (`worker_request`) during the settling Run. */
  readonly explicit_needs_attention: number
  /** Who stopped the settling Run, when a Session Control mutation did. */
  readonly interrupted_by_caller_id: string | null
  /** 1 while a revision request newer than the settling Run is not queued yet. */
  readonly revision_follow_up_owed: number
  /** 1 when the parent's agent sent the settling Run as new work (`parentSentRunSql`). */
  readonly parent_sent_run: number
  /** 1 when the Worker submitted a result during the settling Run. */
  readonly submitted_in_run: number
}

export const SETTLING_STATES = ['working', 'waiting', 'revision_requested']

/**
 * Whether the parent's agent sent Run `runs` as new work, by the rule that reopens an accepted
 * Delegation (`reopenAcceptedDelegationForParentRun`): the intent's author is a
 * `session-agent:<parent>:<run>` caller, and the Run is not a Hive wake (the Host acting for the
 * Worker's own Workers). Reads the `runs` and `contracts` rows of the enclosing query, so
 * settlement (`parentSentRunSql`) and a submission from inside the Run (`parentWorkMaySubmit`)
 * share one rule.
 */
export function runSentByParentAgentSql(sql: SqlClient.SqlClient) {
  return sql`(
    COALESCE(json_extract(runs.intent_json, '$.hiveWake'), 0) != 1
    AND json_extract(runs.intent_json, '$.visualizationCheck') IS NULL
    AND substr(
      COALESCE(
        json_extract(runs.intent_json, '$.authorCallerId'),
        json_extract(runs.intent_json, '$.callerId'),
        ''
      ),
      1,
      length(${'session-agent:'} || contracts.parent_session_id || ${':'})
    ) = ${'session-agent:'} || contracts.parent_session_id || ${':'}
  )`
}

/** Whether the parent's agent sent the settling Run as new work. Read as 1 or 0. */
function parentSentRunSql(sql: SqlClient.SqlClient, runId: string) {
  return sql`(
    SELECT ${runSentByParentAgentSql(sql)} FROM session_runs AS runs WHERE runs.id = ${runId}
  )`
}

/**
 * Whether the settling Run is work the parent sent on top of a result it has not reviewed
 * (ADR 0030, amended 2026-12-14): the Delegation is `ready_for_review` and the parent's agent
 * sent the Run as new work with `follow_up` or a message instead of a revision request. The
 * result stays reviewable whatever the Run does; how it ended reaches the parent as an update
 * that wakes it. Before, settlement captured nothing there, the Worker's `report` was the
 * parent's only word, and a failed Run cannot report: the parent slept until the person asked
 * (PR #610 Hive, 2026-12-13). A wake, or a Run someone else started, still records nothing.
 */
export function isUnreviewedWorkFromParent(contract: WorkerDelegationRow) {
  return contract.state === 'ready_for_review' && contract.parent_sent_run === 1
}

export function loadWorkerDelegation(
  sql: SqlClient.SqlClient,
  sessionId: SessionId,
  runId: string,
) {
  return sql<WorkerDelegationRow>`
    SELECT contracts.id, contracts.parent_session_id, contracts.state,
      contracts.current_specification_revision,
      COALESCE(MAX(submissions.revision), 0) AS latest_submission_revision,
      (contracts.state = ${'needs_attention'}
        AND contracts.attention_cause = ${'worker_request'}
        AND EXISTS (
          SELECT 1 FROM delegation_state_transitions AS transitions
          WHERE transitions.id = (
              SELECT MAX(latest.id) FROM delegation_state_transitions AS latest
              WHERE latest.delegation_id = contracts.id
            )
            AND transitions.to_state = ${'needs_attention'}
            -- Set during the settling Run: an earlier request the parent left unanswered settles
            -- as usual once a later Run completes with text. A Hive wake is not the parent
            -- answering either (its own Workers reported), so its reply never clears the request.
            AND (
              transitions.created_at >= COALESCE(
                (SELECT runs.created_at FROM session_runs AS runs WHERE runs.id = ${runId}), 0
              )
              OR EXISTS (
                SELECT 1 FROM session_runs AS runs
                WHERE runs.id = ${runId}
                  AND (
                    json_extract(runs.intent_json, '$.hiveWake') = 1
                    OR json_extract(runs.intent_json, '$.visualizationCheck') IS NOT NULL
                  )
              )
            )
      )) AS explicit_needs_attention,
      (SELECT runs.interrupted_by_caller_id FROM session_runs AS runs WHERE runs.id = ${runId})
        AS interrupted_by_caller_id,
      ${revisionFollowUpOwedSql(sql, runId)} AS revision_follow_up_owed,
      COALESCE(${parentSentRunSql(sql, runId)}, 0) AS parent_sent_run,
      EXISTS (
        SELECT 1 FROM delegation_submissions AS run_submissions
        WHERE run_submissions.delegation_id = contracts.id
          AND (
            run_submissions.source_run_id = ${runId}
            OR run_submissions.submitted_by = ${'session-agent:'} || ${sessionId} || ${':'} || ${runId}
          )
      ) AS submitted_in_run
    FROM delegation_contracts AS contracts
    LEFT JOIN delegation_submissions AS submissions ON submissions.delegation_id = contracts.id
    WHERE contracts.child_session_id = ${sessionId}
    GROUP BY contracts.id
    LIMIT 1
  `.pipe(Effect.map((rows) => rows[0]))
}
