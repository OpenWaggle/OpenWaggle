import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import {
  SESSION_CONTROL_CONTRACT_VERSION,
  type SessionControlMutationRequest,
} from '@shared/types/session-control'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  QUEEN_CALLER_ID,
  seedHiveWorker,
} from '../../adapters/__tests__/hive-worker-cleanup-fixture'
import { selectHiveParentWakeCandidate } from '../../adapters/sqlite-hive-parent-wake-candidate'
import { wakeCandidateMayWake } from '../../adapters/sqlite-hive-wake-trigger-authority'
import { SqliteSessionReportRepositoryLive } from '../../adapters/sqlite-session-report-repository'
import type {
  SessionControlRunExecutionInput,
  SessionControlRunExecutorShape,
} from '../../ports/session-control-run-executor'
import { SessionReportDeliveryService } from '../../ports/session-report-delivery-service'
import { installHiveParentWakeHandler } from '../hive-parent-wake-request'
import { submitSessionReport } from '../session-report-service'
import { waitFor, workerDelegation } from './delegation-revision.test-support'
import {
  commandHostLayer,
  controlCommandAs,
  seedQueenAuthority,
  useHiveHostTestContext,
  waitForSessionIdle,
} from './hive-worker-cleanup-host.test-harness'

const NEWS = 'Jira news: Herbert accepted Test 2.'

type Delegation = 'accepted' | 'cancelled' | 'ready_for_review' | 'working'

/** The full command path, with the real report store so the Worker's report is recorded. */
function reportingHostLayer(databasePath: string, executor: SessionControlRunExecutorShape) {
  const host = commandHostLayer(databasePath, executor)
  return Layer.mergeAll(
    host,
    SqliteSessionReportRepositoryLive.pipe(Layer.provide(host)),
    // The Queen is idle, so no Run takes the report live.
    Layer.succeed(SessionReportDeliveryService, {
      deliverPendingToActiveRun: () => Effect.succeed(false),
    }),
  )
}

type HostContext = Layer.Success<ReturnType<typeof reportingHostLayer>>

/** A Run on the Worker: by default one the person or a Heartbeat starts, not the Queen's agent. */
function followUpAs(callerId: string, text: string) {
  const command: SessionControlMutationRequest['command'] = {
    operation: 'follow-up',
    sessionId: 'worker',
    input: { text, attachmentIds: [] },
  }
  return controlCommandAs(callerId, 'worker-run', command)
}

function reportToQueen(
  runId: string,
  options?: { readonly wake?: boolean; readonly requestReply?: boolean },
) {
  return submitSessionReport({
    callerId: `session-agent:worker:${runId}`,
    request: {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: `report-${runId}`,
      idempotencyKey: `report-${runId}`,
      command: {
        operation: 'report',
        sessionId: 'worker',
        sourceRunId: runId,
        target: { type: 'queen' },
        input: {
          text: NEWS,
          requestReply: options?.requestReply ?? false,
          ...(options?.wake !== undefined ? { wake: options.wake } : {}),
        },
      },
    },
  })
}

function pendingUpdates(sql: SqlClient.SqlClient) {
  return sql<{ readonly state: string }>`
    SELECT state FROM session_orchestration_updates
    WHERE parent_session_id = ${'queen'} AND status = ${'pending'}
  `
}

/**
 * A Heartbeat keeps running in a Worker whose result the Queen accepted, and tells the Queen
 * about news with `report` (TC-mapping Hive, December 2026). An accepted Delegation records no
 * Worker update when such a Run ends, so the report was the Worker's only word, and the idle
 * Queen read it only when the person next wrote, hours later.
 */
describe('a report from a Worker whose result is already in', () => {
  const host = useHiveHostTestContext('openwaggle-hive-accepted-worker-report-wake-')
  const wakeRequests: string[] = []
  let releaseWakeHandler: (() => void) | undefined
  beforeEach(() => {
    wakeRequests.length = 0
    releaseWakeHandler = installHiveParentWakeHandler((request) => {
      wakeRequests.push(request.parentSessionId)
    })
  })
  afterEach(() => releaseWakeHandler?.())

  /** Runs one Worker Run that reports to the Queen; `whileRunning` reads state before it ends. */
  function reportFromWorkerRun(name: string, state: Delegation, callerId = 'local-user') {
    const runs: SessionControlRunExecutionInput[] = []
    let duringRun: (runId: string) => Effect.Effect<unknown> = () => Effect.void
    let candidateWhileRunning: unknown = 'not read'
    const executor: SessionControlRunExecutorShape = {
      execute: (input) =>
        Effect.gen(function* () {
          runs.push(input)
          candidateWhileRunning = yield* duringRun(input.runId)
          return { terminalStatus: 'completed' as const, finalResponse: 'Reported the news.' }
        }),
    }
    return Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedHiveWorker(sql, { state })
        yield* seedQueenAuthority(sql, host.temporaryRoot)
        // The wake candidate reads the column the Session Control test schema leaves out.
        yield* sql.unsafe('ALTER TABLE sessions ADD COLUMN pi_session_file TEXT')
        // The person started the Queen's last Run, so a wake may act for them.
        yield* sql`
          UPDATE session_runs SET intent_json = ${JSON.stringify({ callerId: 'gui:local-user' })}
          WHERE id = ${'run-queen'}
        `
        const context = yield* Effect.context<HostContext>()
        duringRun = (runId) =>
          Effect.gen(function* () {
            yield* reportToQueen(runId)
            return yield* selectHiveParentWakeCandidate(sql, { parentSessionId: 'queen' })
          }).pipe(Effect.provide(context), Effect.orDie)
        yield* followUpAs(callerId, 'The Jira watch found news.')
        yield* waitFor(() => runs.length === 1)
        yield* waitForSessionIdle('worker')
        const candidate = yield* selectHiveParentWakeCandidate(sql, { parentSessionId: 'queen' })
        return {
          workerRunId: runs[0]?.runId,
          candidateWhileRunning,
          candidate,
          // The Worker Run's agent caused it, and the person started that Run.
          mayWake: candidate ? yield* wakeCandidateMayWake(sql, candidate) : false,
          delegation: yield* workerDelegation(sql),
          updates: yield* pendingUpdates(sql),
        }
      }).pipe(Effect.provide(reportingHostLayer(path.join(host.temporaryRoot, name), executor))),
    )
  }

  it('wakes the idle Queen once the Run that reported has ended', async () => {
    const result = await reportFromWorkerRun('accepted.sqlite', 'accepted')

    // The Delegation stays closed: nobody sent the Worker new work.
    expect(result.delegation.state).toBe('accepted')
    expect(result.updates).toEqual([])
    // A report never wakes anyone while the Run that sent it goes on.
    expect(result.candidateWhileRunning).toBeUndefined()
    expect(wakeRequests).toContain('queen')
    expect(result.candidate).toMatchObject({
      parentSessionId: 'queen',
      callerId: 'gui:local-user',
      triggerCallerIds: [`session-agent:worker:${String(result.workerRunId)}`],
    })
    expect(result.mayWake).toBe(true)
  })

  it('wakes the Queen for a Run it sent while the Worker’s result waits for review', async () => {
    // The result stays as it was, and the Run's reply reaches the Queen as its own update
    // beside the report (ADR 0030, amended 2026-12-14); one wake takes both.
    const result = await reportFromWorkerRun(
      'ready-for-review.sqlite',
      'ready_for_review',
      QUEEN_CALLER_ID,
    )

    expect(result.delegation.state).toBe('ready_for_review')
    expect(result.updates).toEqual([{ state: 'ready_for_review' }])
    expect(result.candidateWhileRunning).toBeUndefined()
    expect(wakeRequests).toContain('queen')
    expect(result.candidate?.triggerCallerIds).toEqual([
      `session-agent:worker:${String(result.workerRunId)}`,
      `session-agent:worker:${String(result.workerRunId)}`,
    ])
    expect(result.mayWake).toBe(true)
  })

  it('leaves a cancelled Worker’s report for the Queen’s next Run', async () => {
    const result = await reportFromWorkerRun('cancelled.sqlite', 'cancelled')

    expect(result.delegation.state).toBe('cancelled')
    expect(result.candidate).toBeUndefined()
  })

  it('wakes a Queen for a Worker still on its task through its result, as before', async () => {
    const result = await reportFromWorkerRun('working.sqlite', 'working')

    expect(result.delegation.state).toBe('ready_for_review')
    expect(result.updates).toEqual([{ state: 'ready_for_review' }])
    expect(result.candidateWhileRunning).toBeUndefined()
    expect(result.candidate?.triggerCallerIds).toContain(
      `session-agent:worker:${String(result.workerRunId)}`,
    )
  })
})
