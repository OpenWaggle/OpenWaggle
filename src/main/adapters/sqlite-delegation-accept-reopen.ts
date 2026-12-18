import type * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { parentWorkMaySubmit } from './sqlite-delegation-wake-replacement'
import type { DelegationContractRow } from './sqlite-session-delegation-support'

/**
 * The Worker's current Run when it is new work the parent's agent sent on top of the result now
 * being accepted (`parentWorkMaySubmit`: sent by the parent, not a Hive wake, started after the
 * latest result, nothing submitted from it yet).
 */
function runningParentWork(sql: SqlClient.SqlClient, contract: DelegationContractRow) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly id: string }>`
      SELECT id FROM session_runs
      WHERE session_id = ${contract.child_session_id}
      ORDER BY created_at DESC, id DESC LIMIT 1
    `
    const runId = rows[0]?.id
    if (runId === undefined) return undefined
    const sentByParent = yield* parentWorkMaySubmit(sql, {
      delegationId: contract.id,
      workerSessionId: contract.child_session_id,
      runId,
    })
    return sentByParent ? runId : undefined
  })
}

/**
 * An accept while new work the parent sent is still running on the Worker reopens the Delegation
 * as `working` at once, as that Run would have if it had started after the accept
 * (`reopenAcceptedDelegationForParentRun`; ADR 0030, amended 2026-12-14). The accepted revision
 * stays accepted; the running work becomes the next result, so its submission is taken and its
 * reply is captured, and either wakes the parent. Before, the Delegation stayed `accepted`, the
 * Worker's submission was refused (`delegation_not_contributable`), its reply recorded nothing,
 * and the parent never heard (PR #618 Hive, run 2b6d89c1). Answers the reopening Run's id.
 */
export function reopenAcceptForRunningParentWork(
  sql: SqlClient.SqlClient,
  input: {
    readonly contract: DelegationContractRow
    readonly submissionRevision: number
    readonly callerId: string
    readonly now: number
  },
) {
  return Effect.gen(function* () {
    const { contract } = input
    const runId = yield* runningParentWork(sql, contract)
    if (runId === undefined) return undefined
    yield* sql`
      INSERT INTO delegation_state_transitions (
        delegation_id, from_state, to_state, reason, actor_session_id, authored_by, created_at
      ) VALUES (
        ${contract.id}, ${'accepted'}, ${'working'},
        ${`Run ${runId}, new work from the parent, was still running when the parent accepted revision ${input.submissionRevision}, so the Delegation is open again.`},
        ${contract.parent_session_id}, ${input.callerId}, ${input.now}
      )
    `
    yield* sql`
      UPDATE delegation_contracts SET state = ${'working'}, updated_at = ${input.now}
      WHERE id = ${contract.id} AND state = ${'accepted'}
    `
    return runId
  })
}
