import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SessionControlMutationRequest } from '@shared/types/session-control'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import type * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  QUEEN_CALLER_ID,
  seedHiveWorker,
} from '../../adapters/__tests__/hive-worker-cleanup-fixture'
import { selectHiveParentWakeCandidate } from '../../adapters/sqlite-hive-parent-wake-candidate'
import {
  RunStartRefused,
  type SessionControlRunExecutionInput,
  type SessionControlRunExecutorShape,
} from '../../ports/session-control-run-executor'
import { installHiveParentWakeHandler } from '../hive-parent-wake-request'
import { installHostErrorReporter } from '../host-error-report'
import { recordingExecutor, waitFor, workerDelegation } from './delegation-revision.test-support'
import {
  commandHostLayer,
  controlCommandAs,
  seedQueenAuthority,
  useHiveHostTestContext,
  waitForSessionIdle,
} from './hive-worker-cleanup-host.test-harness'

const MORE_WORK = 'Now check the error path too.'

type HostContext = Layer.Success<ReturnType<typeof commandHostLayer>>

function sendWorkAs(
  callerId: string,
  key: string,
  operation: 'follow-up' | 'message' = 'follow-up',
) {
  const command: SessionControlMutationRequest['command'] = {
    operation,
    sessionId: 'worker',
    input: { text: MORE_WORK, attachmentIds: [] },
  }
  return controlCommandAs(callerId, key, command)
}

function pendingUpdates(sql: SqlClient.SqlClient) {
  return sql<{ readonly state: string; readonly kind: string; readonly source_run_id: string }>`
    SELECT state, kind, source_run_id FROM session_orchestration_updates
    WHERE parent_session_id = ${'queen'} AND status = ${'pending'}
    ORDER BY created_at, rowid
  `
}

/** Ends each Worker Run as listed, with a reply when it completes. */
function workerRuns(outcomes: readonly ('failed' | 'completed')[]) {
  const runs: SessionControlRunExecutionInput[] = []
  return {
    runs,
    executor: {
      execute: (input: SessionControlRunExecutionInput) =>
        Effect.sync(() => {
          runs.push(input)
          return outcomes[runs.length - 1] === 'failed'
            ? { terminalStatus: 'failed' as const }
            : { terminalStatus: 'completed' as const, finalResponse: `Reply ${runs.length}.` }
        }),
    } satisfies SessionControlRunExecutorShape,
  }
}

type WorkerRuns = ReturnType<typeof workerRuns>

/**
 * The Queen sends more work to a Worker whose result it has not reviewed yet (`ready_for_review`)
 * with `follow_up`, then goes idle. When that Run failed, settlement skipped the Delegation (only a
 * Worker on its task settles), the Worker could not `report`, and the Queen slept until the person
 * asked what happened (PR #610 Hive, 2026-12-13: a Worker Run failed at 18:23 and the Queen heard
 * nothing until 21:02). Now how the Run ended reaches the Queen as an update that wakes her, and
 * the result stays reviewable (ADR 0030, amended 2026-12-14).
 */
describe('new work the parent sends on top of an unreviewed result', () => {
  const host = useHiveHostTestContext('openwaggle-delegation-unreviewed-follow-up-failure-')
  const wakeRequests: string[] = []
  let releaseWakeHandler: (() => void) | undefined
  beforeEach(() => {
    wakeRequests.length = 0
    releaseWakeHandler = installHiveParentWakeHandler((request) => {
      wakeRequests.push(request.parentSessionId)
    })
  })
  afterEach(() => releaseWakeHandler?.())

  function run<A, E>(
    name: string,
    executor: SessionControlRunExecutorShape,
    body: (sql: SqlClient.SqlClient) => Effect.Effect<A, E, HostContext>,
  ) {
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedHiveWorker(sql, { state: 'ready_for_review' })
        yield* seedQueenAuthority(sql, host.temporaryRoot)
        // The wake candidate reads the column the Session Control test schema leaves out.
        yield* sql.unsafe('ALTER TABLE sessions ADD COLUMN pi_session_file TEXT')
        // The person started the Queen's last Run, so a wake may act for them.
        yield* sql`
          UPDATE session_runs SET intent_json = ${JSON.stringify({ callerId: 'gui:local-user' })}
          WHERE id = ${'run-queen'}
        `
        return yield* body(sql)
      }).pipe(Effect.provide(commandHostLayer(path.join(host.temporaryRoot, name), executor))),
    )
  }

  function sendAndSettle(sql: SqlClient.SqlClient, callerId: string, worker: WorkerRuns) {
    return Effect.gen(function* () {
      yield* sendWorkAs(callerId, 'send-work')
      yield* waitFor(() => worker.runs.length === 1)
      yield* waitForSessionIdle('worker')
      return {
        delegation: yield* workerDelegation(sql),
        updates: yield* pendingUpdates(sql),
        candidate: yield* selectHiveParentWakeCandidate(sql, { parentSessionId: 'queen' }),
      }
    })
  }

  it('keeps the result reviewable and wakes the idle parent when the Run fails', async () => {
    const worker = workerRuns(['failed'])
    const result = await run('failed.sqlite', worker.executor, (sql) =>
      sendAndSettle(sql, QUEEN_CALLER_ID, worker),
    )

    expect(result.delegation).toEqual({
      state: 'ready_for_review',
      submissions: [expect.anything()],
    })
    expect(result.updates).toEqual([
      { state: 'ready_for_review', kind: 'run_failed', source_run_id: worker.runs[0]?.runId },
    ])
    expect(wakeRequests).toContain('queen')
    expect(result.candidate).toMatchObject({ parentSessionId: 'queen', callerId: 'gui:local-user' })
  })

  it('sends the reply as an update without capturing it as a result', async () => {
    const worker = workerRuns(['completed'])
    const result = await run('replied.sqlite', worker.executor, (sql) =>
      sendAndSettle(sql, QUEEN_CALLER_ID, worker),
    )

    expect(result.delegation.state).toBe('ready_for_review')
    expect(result.delegation.submissions.map((row) => row.revision)).toEqual([1])
    expect(result.updates).toEqual([
      { state: 'ready_for_review', kind: 'reply', source_run_id: worker.runs[0]?.runId },
    ])
    expect(wakeRequests).toContain('queen')
  })

  // An executor failure is a Host defect, not a provider failure; it used to end as a plain
  // failed Run that nothing reported (ADR 0030, amended 2026-12-14).
  it('reports an executor failure and still tells the parent the Run failed', async () => {
    const reported: unknown[] = []
    const release = installHostErrorReporter((error) => reported.push(error))
    const defect = new Error('executor broke')
    const failing: SessionControlRunExecutorShape = { execute: () => Effect.fail(defect) }
    try {
      const result = await run('executor.sqlite', failing, (sql) =>
        Effect.gen(function* () {
          yield* sendWorkAs(QUEEN_CALLER_ID, 'send-work')
          yield* waitFor(() => wakeRequests.includes('queen'))
          yield* waitForSessionIdle('worker')
          return yield* pendingUpdates(sql)
        }),
      )
      expect(reported).toEqual([defect])
      expect(result.map((update) => update.kind)).toEqual(['run_failed'])
    } finally {
      release()
    }
  })

  // A refused start (authority, model, Pi session file) was shown to the person as the Run's
  // error; it is not a Host defect.
  it('does not report a Run start the executor refused', async () => {
    const reported: unknown[] = []
    const release = installHostErrorReporter((error) => reported.push(error))
    const refused: SessionControlRunExecutorShape = {
      execute: () =>
        Effect.fail(new RunStartRefused(new Error("This Heartbeat's model is refused."))),
    }
    try {
      const result = await run('refused.sqlite', refused, (sql) =>
        Effect.gen(function* () {
          yield* sendWorkAs(QUEEN_CALLER_ID, 'send-work')
          yield* waitFor(() => wakeRequests.includes('queen'))
          yield* waitForSessionIdle('worker')
          return yield* pendingUpdates(sql)
        }),
      )
      expect(reported).toEqual([])
      expect(result.map((update) => update.kind)).toEqual(['run_failed'])
    } finally {
      release()
    }
  })

  /**
   * Sends new work as `callerId`, then submits twice from inside the Worker's Run it starts, as
   * `submitter` names that Run's agent, and notes whether the parent was woken before the Run
   * ended.
   */
  function submitFromSentRun(
    name: string,
    callerId: string,
    submitter = (runId: string) => `session-agent:worker:${runId}`,
  ) {
    const hold = Effect.runSync(Deferred.make<void>())
    const worker = recordingExecutor({ holdFirstRun: hold })
    return run(name, worker.executor, (sql) =>
      Effect.gen(function* () {
        yield* sendWorkAs(callerId, 'send-work')
        yield* waitFor(() => worker.runs.length === 1)
        const runId = worker.runs[0]?.runId ?? ''
        const submit = yield* controlCommandAs(submitter(runId), 'submit', {
          operation: 'delegation-submit',
          sessionId: 'worker',
          delegationId: 'delegation-worker',
          summary: 'The error path is checked too.',
          evidence: [],
        })
        const again = yield* controlCommandAs(submitter(runId), 'submit-again', {
          operation: 'delegation-submit',
          sessionId: 'worker',
          delegationId: 'delegation-worker',
          summary: 'Once more.',
          evidence: [],
        })
        const wokenBeforeReply = wakeRequests.includes('queen')
        yield* Deferred.succeed(hold, undefined)
        yield* waitForSessionIdle('worker')
        return {
          runId,
          wokenBeforeReply,
          submit: submit.outcome,
          again: again.outcome,
          delegation: yield* workerDelegation(sql),
          updates: yield* pendingUpdates(sql),
        }
      }),
    )
  }

  // A Worker submitted from a follow_up its Queen sent on an unreviewed result, the Host refused
  // it (delegation_not_contributable), and the Queen waited for a revision that could not come.
  it.each([
    ['its agent', (runId: string) => `session-agent:worker:${runId}`],
    ['a Waggle it requested', (runId: string) => `session-agent:worker:waggle-of-${runId}`],
  ] as const)(
    'takes a submission from inside the Run, as %s, as the next revision once',
    async (label, submitter) => {
      const result = await submitFromSentRun(
        `submitted-${label.length}.sqlite`,
        QUEEN_CALLER_ID,
        submitter,
      )

      expect(result.submit).toMatchObject({ effect: 'delegation-updated', submissionRevision: 2 })
      expect(result.again).toMatchObject({
        effect: 'rejected',
        code: 'delegation_not_contributable',
      })
      expect(result.delegation.state).toBe('ready_for_review')
      expect(result.delegation.submissions.map((row) => row.revision)).toEqual([1, 2])
      expect(result.updates).toEqual([
        { state: 'ready_for_review', kind: 'submission', source_run_id: result.runId },
        { state: 'ready_for_review', kind: 'reply', source_run_id: result.runId },
      ])
      // The submission wakes the parent; the reply follows as its own update.
      expect(result.wokenBeforeReply).toBe(true)
    },
  )

  it('refuses a submission from a Run the person started', async () => {
    const result = await submitFromSentRun('person-submit.sqlite', 'gui:local-user')

    expect(result.submit).toMatchObject({
      effect: 'rejected',
      code: 'delegation_not_contributable',
    })
    expect(result.delegation.submissions.map((row) => row.revision)).toEqual([1])
  })

  it('records nothing for a Run the person started', async () => {
    const worker = workerRuns(['failed'])
    const result = await run('person.sqlite', worker.executor, (sql) =>
      sendAndSettle(sql, 'gui:local-user', worker),
    )

    expect(result.delegation.state).toBe('ready_for_review')
    expect(result.updates).toEqual([])
  })
})
