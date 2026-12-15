import * as SqlClient from 'effect/sql/SqlClient'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { QUEEN_CALLER_ID } from '../../adapters/__tests__/hive-worker-cleanup-fixture'
import { recordingExecutor, waitFor, workerDelegation } from './delegation-revision.test-support'
import {
  type HostContext,
  pendingUpdates,
  sendWorkAs,
  useUnreviewedWorkerHost,
} from './delegation-unreviewed-follow-up.test-support'
import { controlCommandAs, waitForSessionIdle } from './hive-worker-cleanup-host.test-harness'

const workerAgent = (runId: string) => `session-agent:worker:${runId}`

function submitAs(callerId: string, key: string, summary: string) {
  return controlCommandAs(callerId, key, {
    operation: 'delegation-submit',
    sessionId: 'worker',
    delegationId: 'delegation-worker',
    summary,
    evidence: [],
  })
}

function acceptRevisionOne(callerId = QUEEN_CALLER_ID) {
  return controlCommandAs(callerId, 'queen-accept', {
    operation: 'delegation-accept',
    sessionId: 'queen',
    delegationId: 'delegation-worker',
    submissionRevision: 1,
  })
}

/**
 * The Queen sends a Worker whose result waits for review more work. While that Run is going the
 * Worker may submit the next revision once, and a Queen who accepts the earlier result meanwhile
 * reopens the Delegation for it (ADR 0030, amended 2026-12-14). The Host used to refuse both
 * submissions with delegation_not_contributable, the Worker wrote the refusal in its reply, and
 * the Queen waited for a revision that could not come (PR #618 Hive, Queen c8f52e7b).
 */
describe('a submission from new work the parent sent on an unreviewed result', () => {
  const { wakeRequests, run } = useUnreviewedWorkerHost(
    'openwaggle-delegation-unreviewed-follow-up-submit-',
  )

  /**
   * Sends new work as `callerId` and, inside the Worker Run it starts, runs `during` (as
   * `submitter` names that Run's agent), noting whether the parent was woken before the Run ended.
   */
  function duringSentRun<A, E>(
    name: string,
    callerId: string,
    during: (submitter: string) => Effect.Effect<A, E, HostContext>,
    submitter = workerAgent,
  ) {
    const hold = Effect.runSync(Deferred.make<void>())
    const worker = recordingExecutor({ holdFirstRun: hold })
    return run(name, worker.executor, (sql) =>
      Effect.gen(function* () {
        yield* sendWorkAs(callerId, 'send-work')
        yield* waitFor(() => worker.runs.length === 1)
        const runId = worker.runs[0]?.runId ?? ''
        const steps = yield* during(submitter(runId))
        const wokenBeforeReply = wakeRequests.includes('queen')
        yield* Deferred.succeed(hold, undefined)
        yield* waitForSessionIdle('worker')
        return {
          runId,
          steps,
          wokenBeforeReply,
          delegation: yield* workerDelegation(sql),
          updates: yield* pendingUpdates(sql),
        }
      }),
    )
  }

  const submitTwice = (submitter: string) =>
    Effect.all([
      submitAs(submitter, 'submit', 'The error path is checked too.'),
      submitAs(submitter, 'submit-again', 'Once more.'),
    ]).pipe(Effect.map(([submit, again]) => ({ submit: submit.outcome, again: again.outcome })))

  it.each([
    ['its agent', workerAgent],
    ['a Waggle it requested', (runId: string) => `session-agent:worker:waggle-of-${runId}`],
  ] as const)('takes one submission, as %s, as the next revision', async (label, submitter) => {
    const result = await duringSentRun(
      `submitted-${label.length}.sqlite`,
      QUEEN_CALLER_ID,
      submitTwice,
      submitter,
    )

    expect(result.steps.submit).toMatchObject({
      effect: 'delegation-updated',
      submissionRevision: 2,
    })
    expect(result.steps.again).toMatchObject({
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
  })

  it('refuses a submission from a Run the person started', async () => {
    const result = await duringSentRun('person-submit.sqlite', 'gui:local-user', submitTwice)

    expect(result.steps.submit).toMatchObject({
      effect: 'rejected',
      code: 'delegation_not_contributable',
    })
    expect(result.delegation.submissions.map((row) => row.revision)).toEqual([1])
  })

  // The Queen accepted revision 5 while the follow_up she queued was running; the Worker's
  // submission was refused (state accepted) and its reply recorded nothing (run 2b6d89c1).
  it('reopens an accept made during the Run, so its submission still reaches the parent', async () => {
    const result = await duringSentRun('accepted-submit.sqlite', QUEEN_CALLER_ID, (submitter) =>
      Effect.gen(function* () {
        const accept = yield* acceptRevisionOne()
        const submit = yield* submitAs(submitter, 'submit', 'The error path is checked too.')
        return { accept: accept.outcome, submit: submit.outcome }
      }),
    )

    expect(result.steps.accept).toMatchObject({
      effect: 'delegation-updated',
      delegationState: 'working',
      submissionRevision: 1,
      reopenedForRunId: result.runId,
    })
    expect(result.steps.submit).toMatchObject({ submissionRevision: 2 })
    expect(result.delegation.state).toBe('ready_for_review')
    expect(result.updates.map((update) => update.kind)).toEqual(['submission', 'reply'])
    expect(result.wokenBeforeReply).toBe(true)
  })

  it('replays a reopening accept without reopening again', async () => {
    const result = await duringSentRun('accept-replay.sqlite', QUEEN_CALLER_ID, () =>
      Effect.gen(function* () {
        const first = yield* acceptRevisionOne()
        const again = yield* acceptRevisionOne()
        const sql = yield* SqlClient.SqlClient
        const reopens = yield* sql<{ readonly count: number }>`
          SELECT COUNT(*) AS count FROM delegation_state_transitions
          WHERE delegation_id = ${'delegation-worker'} AND from_state = ${'accepted'}
        `
        return { first, again, reopens: reopens[0]?.count }
      }),
    )

    expect(result.steps.again.replayed).toBe(true)
    expect(result.steps.again.outcome).toEqual(result.steps.first.outcome)
    expect(result.steps.reopens).toBe(1)
  })

  it('reopens an accept the person makes during the Run', async () => {
    const result = await duringSentRun('person-accepts.sqlite', QUEEN_CALLER_ID, () =>
      acceptRevisionOne('gui:local-user').pipe(Effect.map((accept) => accept.outcome)),
    )

    expect(result.steps).toMatchObject({
      delegationState: 'working',
      reopenedForRunId: result.runId,
    })
  })

  it('captures the reply of a reopened Run that does not submit', async () => {
    const result = await duringSentRun('accepted-reply.sqlite', QUEEN_CALLER_ID, () =>
      acceptRevisionOne().pipe(Effect.map((accept) => accept.outcome)),
    )

    expect(result.steps).toMatchObject({ delegationState: 'working' })
    expect(result.delegation.state).toBe('ready_for_review')
    expect(result.delegation.submissions.map((row) => row.revision)).toEqual([1, 2])
    // Captured from the reply, as for any Worker on its task.
    expect(result.updates).toEqual([
      { state: 'ready_for_review', kind: 'reply', source_run_id: result.runId },
    ])
    expect(wakeRequests).toContain('queen')
  })

  // The Run's result is the one accepted, so its closing reply ("Done, submitted.") must not
  // become a new revision.
  it('keeps an accept of the result the running Run submitted', async () => {
    const result = await duringSentRun('accept-own.sqlite', QUEEN_CALLER_ID, (submitter) =>
      Effect.gen(function* () {
        yield* submitAs(submitter, 'submit', 'The error path is checked too.')
        const accept = yield* controlCommandAs(QUEEN_CALLER_ID, 'queen-accept', {
          operation: 'delegation-accept',
          sessionId: 'queen',
          delegationId: 'delegation-worker',
          submissionRevision: 2,
        })
        return accept.outcome
      }),
    )

    expect(result.steps).toMatchObject({ delegationState: 'accepted' })
    expect(result.delegation.state).toBe('accepted')
    expect(result.delegation.submissions.map((row) => row.revision)).toEqual([1, 2])
  })

  it('keeps an accept made during a Run the person started', async () => {
    const result = await duringSentRun('person-accept.sqlite', 'gui:local-user', () =>
      acceptRevisionOne().pipe(Effect.map((accept) => accept.outcome)),
    )

    expect(result.steps).toMatchObject({ delegationState: 'accepted' })
    expect(result.steps).not.toHaveProperty('reopenedForRunId')
    expect(result.delegation.state).toBe('accepted')
  })
})
