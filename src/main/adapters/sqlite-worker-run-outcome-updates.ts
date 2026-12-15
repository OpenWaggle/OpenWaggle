import type * as SqlClient from 'effect/sql/SqlClient'
import { SessionId } from '@shared/types/brand'
import type { OrchestrationUpdateKind } from '@shared/types/orchestration-update'
import * as Effect from 'effect/Effect'
import { sessionAgentCallerId } from '../domain/session-control/root-session-project-reach'
import type {
  SessionControlRunLifecycleRepositoryShape,
  SessionControlWorkerSettlementUpdate,
} from '../ports/session-control-run-lifecycle-repository'
import { markRunFailedAttention } from './sqlite-delegation-attention'
import { insertOrchestrationUpdate } from './sqlite-session-orchestration-update-insert'
import {
  isUnreviewedWorkFromParent,
  SETTLING_STATES,
  type WorkerDelegationRow,
} from './sqlite-worker-delegation-row'

/**
 * The orchestration updates a settled Worker Run records for its parent (ADR 0030, amended
 * 2026-12-14): how an unsuccessful Run ended, and a reply that is not captured as a result.
 */

export function updateIdFor(
  contract: WorkerDelegationRow,
  runId: string,
  kind: OrchestrationUpdateKind,
) {
  return `orchestration:${contract.id}:${runId}:${kind.replaceAll('_', '-')}`
}

export function insertSettlementUpdate(
  sql: SqlClient.SqlClient,
  input: {
    readonly updateId: string
    readonly contract: WorkerDelegationRow
    readonly settlement: WorkerSettlement
    readonly state: 'ready_for_review' | 'needs_attention'
    readonly kind: OrchestrationUpdateKind
    readonly submissionRevision?: number
    readonly summary: string
    readonly now: number
    readonly mayWake?: boolean
  },
) {
  return insertOrchestrationUpdate(sql, {
    updateId: input.updateId,
    parentSessionId: input.contract.parent_session_id,
    workerSessionId: input.settlement.sessionId,
    delegationId: input.contract.id,
    sourceRunId: input.settlement.runId,
    state: input.state,
    kind: input.kind,
    ...(input.submissionRevision === undefined
      ? {}
      : { submissionRevision: input.submissionRevision }),
    summary: input.summary,
    now: input.now,
    ...(input.mayWake === undefined ? {} : { mayWake: input.mayWake }),
    // Whoever stopped a Run that did not complete caused its end; otherwise its own agent, so
    // whoever started it. Only a completed Run proves a late stop changed nothing.
    triggerCallerId:
      (input.settlement.terminalStatus === 'completed'
        ? null
        : input.contract.interrupted_by_caller_id) ??
      sessionAgentCallerId(input.settlement.sessionId, input.settlement.runId),
  })
}

type WorkerSettlement = Pick<
  Parameters<SessionControlRunLifecycleRepositoryShape['settle']>[0],
  'sessionId' | 'runId' | 'terminalStatus'
>

/**
 * Settles a Run that failed, was interrupted, ended without a reply or was lost when the Host
 * stopped. A Worker on its task needs its parent (`needs_attention`, ADR 0059); new work the
 * parent sent on top of an unreviewed result leaves that result reviewable and tells the parent
 * how the Run ended. Anything else records nothing: a failed wake, or a Run someone else started
 * on a Worker whose result is in.
 */
export function settleUnsuccessfulWorker(
  sql: SqlClient.SqlClient,
  input: {
    readonly contract: WorkerDelegationRow
    readonly settlement: WorkerSettlement
    readonly kind: OrchestrationUpdateKind
    /** How the Run ended, completing "Worker Run <id> …": `failed`, `was lost when …`. */
    readonly ended: string
    readonly now: number
    /** False for a Run lost long ago: its parent reads the update at its next Run. */
    readonly mayWake?: boolean
  },
) {
  return Effect.gen(function* () {
    const onTask = SETTLING_STATES.includes(input.contract.state)
    if (!onTask && !isUnreviewedWorkFromParent(input.contract)) return undefined
    const parentSessionId = SessionId(input.contract.parent_session_id)
    const state = onTask ? 'needs_attention' : 'ready_for_review'
    const updateId = updateIdFor(input.contract, input.settlement.runId, input.kind)
    if (onTask) {
      yield* markRunFailedAttention(sql, {
        delegationId: input.contract.id,
        workerSessionId: input.settlement.sessionId,
        fromState: input.contract.state,
        summary: `Worker Run ${input.settlement.runId} ${input.ended} and needs attention.`,
        now: input.now,
      })
    }
    const summary = onTask
      ? `Worker Run ${input.settlement.runId} ${input.ended} and needs attention.`
      : `Worker Run ${input.settlement.runId}, the new work you sent, ${input.ended}. Submission revision ${String(input.contract.latest_submission_revision)} is still up for review.`
    yield* insertSettlementUpdate(sql, {
      updateId,
      contract: input.contract,
      settlement: input.settlement,
      state,
      kind: input.kind,
      summary,
      now: input.now,
      ...(input.mayWake === undefined ? {} : { mayWake: input.mayWake }),
    })
    const orchestrationUpdate = {
      updateId,
      parentSessionId,
      workerSessionId: input.settlement.sessionId,
      delegationId: input.contract.id,
      sourceRunId: input.settlement.runId,
      state,
    } as const
    const settled: SessionControlWorkerSettlementUpdate = onTask
      ? {
          delegationUpdate: {
            delegationId: input.contract.id,
            parentSessionId,
            state: 'needs_attention',
          },
          orchestrationUpdate,
        }
      : { orchestrationUpdate }
    return settled
  })
}

/**
 * The end-of-turn reply of a Run whose result stays as it is (ADR 0030, amended 2026-12-14): new
 * work the parent sent on top of an unreviewed result, or a Run in which the Worker submitted.
 * The reply reaches the parent as its own update, after any submission the Run made; it is not
 * captured as a result.
 */
export function recordReplyWithoutCapture(
  sql: SqlClient.SqlClient,
  input: {
    readonly contract: WorkerDelegationRow
    readonly settlement: WorkerSettlement
    readonly reply: string
    readonly now: number
  },
) {
  return Effect.gen(function* () {
    const fromParent = isUnreviewedWorkFromParent(input.contract)
    if (input.contract.state !== 'ready_for_review') return undefined
    if (!fromParent && input.contract.submitted_in_run !== 1) return undefined
    const updateId = updateIdFor(input.contract, input.settlement.runId, 'reply')
    yield* insertSettlementUpdate(sql, {
      updateId,
      contract: input.contract,
      settlement: input.settlement,
      state: 'ready_for_review',
      kind: 'reply',
      summary: input.reply,
      now: input.now,
    })
    const settled: SessionControlWorkerSettlementUpdate = {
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
