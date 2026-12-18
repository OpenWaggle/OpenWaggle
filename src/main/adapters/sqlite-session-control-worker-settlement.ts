import type * as SqlClient from 'effect/sql/SqlClient'
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type {
  SessionControlRunLifecycleRepositoryShape,
  SessionControlTerminalRunStatus,
  SessionControlWorkerSettlementUpdate,
} from '../ports/session-control-run-lifecycle-repository'
import { wakeMayReplaceResult } from './sqlite-delegation-wake-replacement'
import { ORCHESTRATION_UPDATE_SUMMARY_LIMIT } from './sqlite-session-orchestration-update-insert'
import {
  loadWorkerDelegation,
  SETTLING_STATES,
  type WorkerDelegationRow,
} from './sqlite-worker-delegation-row'
import {
  insertSettlementUpdate,
  recordReplyWithoutCapture,
  settleUnsuccessfulWorker,
  updateIdFor,
} from './sqlite-worker-run-outcome-updates'

/** The update kind of a Run that did not complete with a reply. */
function unsuccessfulRunKind(terminalStatus: SessionControlTerminalRunStatus) {
  if (terminalStatus === 'failed') return 'run_failed'
  if (terminalStatus === 'completed') return 'run_empty'
  return 'run_interrupted'
}

/**
 * Whether a Run that completed with a reply settles this Delegation: a state it works in, or a
 * wake after its unreviewed result (`wakeMayReplaceResult`). A failed or empty wake leaves that
 * result reviewable.
 */
function settlesWithReply(
  sql: SqlClient.SqlClient,
  contract: WorkerDelegationRow,
  settlement: { readonly sessionId: string; readonly runId: string },
) {
  // The Run never saw the parent's feedback, so its reply is not the revision; the revision
  // request about to be queued starts the Run that is (`revisionFollowUpOwedSql`).
  if (contract.revision_follow_up_owed === 1) return Effect.succeed(false)
  if ([...SETTLING_STATES, 'needs_attention'].includes(contract.state)) return Effect.succeed(true)
  if (contract.state !== 'ready_for_review') return Effect.succeed(false)
  return wakeMayReplaceResult(sql, {
    delegationId: contract.id,
    workerSessionId: settlement.sessionId,
    runId: settlement.runId,
    whileActive: false,
  })
}

function settleCompletedWorker(
  sql: SqlClient.SqlClient,
  input: {
    readonly contract: WorkerDelegationRow
    readonly settlement: Parameters<SessionControlRunLifecycleRepositoryShape['settle']>[0]
    readonly now: number
  },
) {
  return Effect.gen(function* () {
    const reply = input.settlement.finalResponse?.trim()
    if (!reply) return undefined
    if (!(yield* settlesWithReply(sql, input.contract, input.settlement))) {
      return yield* recordReplyWithoutCapture(sql, { ...input, reply })
    }
    // A Worker that asked for attention in this Run, or in any Run before a Hive wake, stays
    // there: its reply explains the request and is not a result. A Host-set needs_attention, or
    // one from an earlier Run the parent has since answered, is resolved here.
    if (input.contract.explicit_needs_attention === 1) return undefined
    const revision = input.contract.latest_submission_revision + 1
    const summary = reply.slice(0, ORCHESTRATION_UPDATE_SUMMARY_LIMIT)
    yield* sql`
      INSERT INTO delegation_submissions (
        delegation_id, revision, specification_revision, summary, submitted_by,
        source_run_id, provenance, created_at
      ) VALUES (
        ${input.contract.id}, ${revision}, ${input.contract.current_specification_revision},
        ${summary}, ${'session-host'}, ${input.settlement.runId}, ${'host-captured'}, ${input.now}
      )
    `
    yield* sql`
      INSERT INTO delegation_evidence (
        delegation_id, submission_revision, ordinal, kind, summary,
        reference, provenance_json, created_at
      ) VALUES (
        ${input.contract.id}, ${revision}, ${0}, ${'observed-command'},
        ${'The Session Host observed a normally completed Worker Run.'},
        ${input.settlement.runId},
        ${'{"source":"session-host","observation":"run-completed"}'}, ${input.now}
      )
    `
    yield* sql`
      UPDATE delegation_contracts
      SET state = ${'ready_for_review'}, attention_cause = NULL, updated_at = ${input.now}
      WHERE id = ${input.contract.id}
    `
    const updateId = updateIdFor(input.contract, input.settlement.runId, 'reply')
    yield* insertSettlementUpdate(sql, {
      updateId,
      contract: input.contract,
      settlement: input.settlement,
      state: 'ready_for_review',
      kind: 'reply',
      submissionRevision: revision,
      summary,
      now: input.now,
    })
    const settled: SessionControlWorkerSettlementUpdate = {
      delegationUpdate: {
        delegationId: input.contract.id,
        parentSessionId: SessionId(input.contract.parent_session_id),
        state: 'ready_for_review',
        submissionRevision: revision,
      },
      orchestrationUpdate: {
        updateId,
        parentSessionId: SessionId(input.contract.parent_session_id),
        workerSessionId: input.settlement.sessionId,
        delegationId: input.contract.id,
        sourceRunId: input.settlement.runId,
        state: 'ready_for_review',
      },
    }
    return settled
  })
}

/**
 * Whether a Worker Run the parent's agent sent ended with nothing for the parent, when every Hive
 * rule says it should hear (ADR 0030, amended 2026-12-14). Settlement never does this today; the
 * check reports it if a later change does, instead of a parent sleeping until the person asks.
 * A Worker that is closed, asked for help itself, has more queued work, or owes a revision is
 * expected to stay silent.
 */
function parentRunUnsignalled(
  contract: WorkerDelegationRow,
  hasScheduledFollowUp: boolean,
  settled: SessionControlWorkerSettlementUpdate | undefined,
) {
  if (contract.parent_sent_run !== 1 || settled?.orchestrationUpdate) return false
  if (hasScheduledFollowUp || contract.revision_follow_up_owed === 1) return false
  return [...SETTLING_STATES, 'ready_for_review'].includes(contract.state)
}

export function settleWorkerDelegation(
  sql: SqlClient.SqlClient,
  settlement: Parameters<SessionControlRunLifecycleRepositoryShape['settle']>[0],
  hasScheduledFollowUp: boolean,
  now: number,
) {
  return Effect.gen(function* () {
    const contract = yield* loadWorkerDelegation(sql, settlement.sessionId, settlement.runId)
    if (!contract) return undefined
    const settled = yield* settleLoadedWorker(sql, contract, settlement, hasScheduledFollowUp, now)
    if (!parentRunUnsignalled(contract, hasScheduledFollowUp, settled)) return settled
    const flagged: SessionControlWorkerSettlementUpdate = {
      ...settled,
      parentRunUnsignalled: true,
    }
    return flagged
  })
}

function settleLoadedWorker(
  sql: SqlClient.SqlClient,
  contract: WorkerDelegationRow,
  settlement: Parameters<SessionControlRunLifecycleRepositoryShape['settle']>[0],
  hasScheduledFollowUp: boolean,
  now: number,
) {
  return Effect.gen(function* () {
    if (settlement.terminalStatus !== 'completed') {
      return yield* settleUnsuccessfulWorker(sql, {
        contract,
        settlement,
        kind: unsuccessfulRunKind(settlement.terminalStatus),
        ended: settlement.terminalStatus,
        now,
      })
    }
    if (hasScheduledFollowUp) return undefined
    if (!settlement.finalResponse?.trim()) {
      return yield* settleUnsuccessfulWorker(sql, {
        contract,
        settlement,
        kind: 'run_empty',
        ended: 'completed without a textual final response',
        now,
      })
    }
    return yield* settleCompletedWorker(sql, { contract, settlement, now })
  })
}
