import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import {
  SESSION_CONTROL_CONTRACT_VERSION,
  type SessionControlMutationRequest,
} from '@shared/types/session-control'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { seedHiveWorker } from '../../adapters/__tests__/hive-worker-cleanup-fixture'
import { selectHiveParentWakeCandidate } from '../../adapters/sqlite-hive-parent-wake-candidate'
import {
  IDLE_ANCESTOR_REPORT_NOTE,
  REPORT_WAKE_REQUIRES_ANCESTOR_MESSAGE,
} from '../../adapters/sqlite-report-wake-policy'
import { SqliteSessionReportRepositoryLive } from '../../adapters/sqlite-session-report-repository'
import type {
  SessionControlRunExecutionInput,
  SessionControlRunExecutorShape,
} from '../../ports/session-control-run-executor'
import { SessionReportDeliveryService } from '../../ports/session-report-delivery-service'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { wakeSessionForPendingReports } from '../hive-parent-wake'
import { installHiveParentWakeHandler } from '../hive-parent-wake-request'
import { submitSessionReport } from '../session-report-service'
import { waitFor } from './delegation-revision.test-support'
import {
  commandHostLayer,
  controlCommandAs,
  seedQueenAuthority,
  useHiveHostTestContext,
  waitForSessionIdle,
} from './hive-worker-cleanup-host.test-harness'

function reportingHostLayer(databasePath: string, executor: SessionControlRunExecutorShape) {
  const host = commandHostLayer(databasePath, executor)
  return Layer.mergeAll(
    host,
    SqliteSessionReportRepositoryLive.pipe(Layer.provide(host)),
    Layer.succeed(SessionReportDeliveryService, {
      deliverPendingToActiveRun: () => Effect.succeed(false),
    }),
    Layer.succeed(
      SettingsService,
      fromPartial<SettingsServiceShape>({
        get: () => Effect.succeed(fromPartial({ sessionHostRunCeiling: 8 })),
      }),
    ),
  )
}

type HostContext = Layer.Success<ReturnType<typeof reportingHostLayer>>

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
        target: { type: 'queen' },
        input: {
          text: 'Need Queen input on ADR numbering.',
          requestReply: options?.requestReply ?? false,
          ...(options?.wake !== undefined ? { wake: options.wake } : {}),
        },
      },
    },
  })
}

describe('working Worker mid-Run report wake and manual Wake to read', () => {
  const host = useHiveHostTestContext('hive-worker-report-wake-')
  const wakeRequests: string[] = []
  let uninstallWake: (() => void) | null = null

  beforeEach(() => {
    wakeRequests.length = 0
    uninstallWake = installHiveParentWakeHandler((request) => {
      wakeRequests.push(request.parentSessionId)
    })
  })

  afterEach(() => {
    uninstallWake?.()
    uninstallWake = null
  })

  it.each([
    ['wake: true', { wake: true }],
    ['requestReply: true', { requestReply: true }],
  ] as const)(
    'wakes an idle Queen immediately while a working Worker Run is still active when %s is set',
    async (_label, options) => {
      const runs: SessionControlRunExecutionInput[] = []
      let duringRun: (runId: string) => Effect.Effect<unknown> = () => Effect.void
      let whileRunningResult: unknown
      const executor: SessionControlRunExecutorShape = {
        execute: (input) =>
          Effect.gen(function* () {
            runs.push(input)
            whileRunningResult = yield* duringRun(input.runId)
            return { terminalStatus: 'completed' as const, finalResponse: 'Still working.' }
          }),
      }

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* seedHiveWorker(sql, { state: 'working' })
          yield* seedQueenAuthority(sql, host.temporaryRoot)
          yield* sql.unsafe('ALTER TABLE sessions ADD COLUMN pi_session_file TEXT')
          yield* sql`
            UPDATE session_runs SET intent_json = ${JSON.stringify({ callerId: 'gui:local-user' })}
            WHERE id = ${'run-queen'}
          `
          const context = yield* Effect.context<HostContext>()
          duringRun = (runId) =>
            Effect.gen(function* () {
              const reportResponse = yield* reportToQueen(runId, options)
              const midRunCandidate = yield* selectHiveParentWakeCandidate(sql, {
                parentSessionId: 'queen',
              })
              return { reportResponse, midRunCandidate }
            }).pipe(Effect.provide(context), Effect.orDie)
          yield* followUpAs('local-user', 'Work on the task and check with the Queen.')
          yield* waitFor(() => runs.length === 1)
          yield* waitForSessionIdle('worker')
          return { workerRunId: runs[0]?.runId, whileRunningResult }
        }).pipe(
          Effect.provide(
            reportingHostLayer(path.join(host.temporaryRoot, `wake-${_label}.sqlite`), executor),
          ),
        ),
      )

      expect(wakeRequests).toContain('queen')
      expect(result.whileRunningResult).toMatchObject({
        reportResponse: { outcome: { effect: 'accepted-report' } },
        midRunCandidate: {
          parentSessionId: 'queen',
          callerId: 'gui:local-user',
          triggerCallerIds: [`session-agent:worker:${String(result.workerRunId)}`],
        },
      })
    },
  )

  it('returns an idle-target note on passive working report, refuses downward wake, and wakes on manual click', async () => {
    const runs: SessionControlRunExecutionInput[] = []
    const executor: SessionControlRunExecutorShape = {
      execute: (input) =>
        Effect.sync(() => {
          runs.push(input)
          return { terminalStatus: 'completed' as const, finalResponse: 'Read pending reports.' }
        }),
    }
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* seedHiveWorker(sql, { state: 'working' })
        yield* seedQueenAuthority(sql, host.temporaryRoot)
        yield* sql.unsafe('ALTER TABLE sessions ADD COLUMN pi_session_file TEXT')
        // Even if the user stopped the Queen, a manual "Wake to read" click starts a wake Run.
        yield* sql`UPDATE session_runs SET status = ${'interrupted'} WHERE id = ${'run-queen'}`
        const passiveOutcome = yield* submitSessionReport({
          callerId: 'local-user',
          request: {
            contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
            requestId: 'passive-1',
            idempotencyKey: 'passive-1',
            command: {
              operation: 'report',
              sessionId: 'worker',
              target: { type: 'queen' },
              input: { text: 'FYI progress note', requestReply: false },
            },
          },
        })
        const downwardWake = yield* submitSessionReport({
          callerId: 'local-user',
          request: {
            contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
            requestId: 'downward-wake',
            idempotencyKey: 'downward-wake',
            command: {
              operation: 'report',
              sessionId: 'queen',
              target: { type: 'session', sessionId: 'worker' },
              input: { text: 'Heads up', requestReply: false, wake: true },
            },
          },
        })
        const wakeRequestsBeforeManual = [...wakeRequests]
        const manualWake = yield* wakeSessionForPendingReports('queen')
        yield* waitFor(() => runs.some((entry) => entry.sessionId === 'queen'))
        yield* waitForSessionIdle('queen')
        return { passiveOutcome, downwardWake, wakeRequestsBeforeManual, manualWake }
      }).pipe(
        Effect.provide(
          reportingHostLayer(path.join(host.temporaryRoot, 'passive-and-manual.sqlite'), executor),
        ),
      ),
    )

    expect(result.wakeRequestsBeforeManual).toEqual([])
    expect(result.passiveOutcome.outcome).toMatchObject({
      effect: 'accepted-report',
      note: IDLE_ANCESTOR_REPORT_NOTE,
    })
    expect(result.downwardWake.outcome).toMatchObject({
      effect: 'rejected',
      code: 'report_wake_requires_ancestor',
      message: REPORT_WAKE_REQUIRES_ANCESTOR_MESSAGE,
    })
    expect(result.manualWake).toMatchObject({ status: 'started' })
    expect(runs).toEqual([
      expect.objectContaining({
        sessionId: 'queen',
        intent: expect.objectContaining({ hiveWake: true, manualReportWake: true }),
      }),
    ])
  })
})
