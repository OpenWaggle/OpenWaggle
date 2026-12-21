import type { SessionHostEventCursor } from '@shared/types/session-host-event'
import type { SessionWaitTarget } from '@shared/types/session-wait'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { vi } from 'vitest'
import { SessionQueryRepository } from '../../ports/session-query-repository'
import { SessionReportRepository } from '../../ports/session-report-repository'
import { SessionWaitService } from '../../ports/session-wait-service'
import { installSessionHostEventRuntime } from '../../session-host/session-host-events'
import { SessionHostEventHub, type SessionHostEventHubOptions } from '../session-host-event-hub'
import { SessionHostLiveness } from '../session-host-liveness'
import { SessionWaitServiceLive } from '../session-wait-service'

interface SessionState {
  readonly stateRevision: number
  readonly activeRunId: string | null
  readonly pendingFollowUpCount: number
}

export interface SessionWaitTestHarnessOptions {
  /** Event hub limits, lowered to force the slow-consumer path. */
  readonly eventHub?: Omit<SessionHostEventHubOptions, 'hostInstanceId'>
  /** Runs inside each status read after it captured the state, as Host events can arrive mid-read. */
  readonly onStatusRead?: (sessionId: string) => void
}

export function createSessionWaitTestHarness(options: SessionWaitTestHarnessOptions = {}) {
  let statusReads = 0
  const states = new Map<string, SessionState>()
  const exportStatuses = new Map<string, 'queued' | 'running' | 'completed'>()
  const deliveredReports = new Set<string>()
  const correlatedReplies = new Map<
    string,
    {
      readonly reportId: string
      readonly replyToReportId: string
      readonly sourceSessionId: string
    }
  >()
  const eventHub = new SessionHostEventHub({ ...options.eventHub, hostInstanceId: 'host-wait' })
  const liveness = new SessionHostLiveness({
    idleGracePeriodMs: 60_000,
    requestShutdown: vi.fn(),
  })
  const releaseRuntime = installSessionHostEventRuntime({ eventHub, liveness })
  const repository = Layer.succeed(SessionQueryRepository, {
    execute: ({ request }) => {
      if (request.query.operation === 'exports-read') {
        const status = exportStatuses.get(request.query.exportOperationId)
        return Effect.succeed({
          contractVersion: 2 as const,
          requestId: request.requestId,
          outcome: status
            ? {
                operation: 'exports-read' as const,
                export: {
                  exportOperationId: request.query.exportOperationId,
                  sessionId: request.query.sessionId,
                  format: 'jsonl' as const,
                  destinationPath: '/tmp/export.jsonl',
                  status,
                  branchScope: 'tree' as const,
                  includeQueueBodies: false,
                  resources: [],
                  progress: {
                    recordsWritten: status === 'completed' ? 2 : 1,
                    resourcesWritten: 0,
                    bytesWritten: status === 'completed' ? 200 : 100,
                  },
                  createdAt: 1,
                  updatedAt: status === 'completed' ? 3 : 2,
                },
              }
            : {
                operation: 'exports-read' as const,
                error: {
                  code: 'export_not_found' as const,
                  kind: 'not_found' as const,
                  message: 'missing',
                },
              },
        })
      }
      if (request.query.operation !== 'status') throw new Error('Expected status query.')
      statusReads += 1
      const state = states.get(request.query.sessionId)
      options.onStatusRead?.(request.query.sessionId)
      return Effect.succeed({
        contractVersion: 2 as const,
        requestId: request.requestId,
        outcome: state
          ? {
              operation: 'status' as const,
              sessionId: request.query.sessionId,
              stateRevision: state.stateRevision,
              queueState: 'running' as const,
              queueRevision: 0,
              activeRunId: state.activeRunId,
              ...(state.activeRunId ? { activeRunStatus: 'active' } : {}),
              pendingFollowUpCount: state.pendingFollowUpCount,
            }
          : {
              operation: 'status' as const,
              error: {
                code: 'session_not_found' as const,
                kind: 'not_found' as const,
                message: 'missing',
              },
            },
      })
    },
  })
  const reportRepository = Layer.succeed(
    SessionReportRepository,
    SessionReportRepository.of({
      execute: () => Effect.die('Unexpected report execution.'),
      listPending: () => Effect.succeed([]),
      markDelivered: () => Effect.void,
      listImmediateWakeTargets: () => Effect.succeed([]),
      sessionPiFileForWake: () => Effect.succeed(null),
      observeWaitCondition: ({ target }) => {
        if (target.condition === 'report-delivered') {
          return Effect.succeed({
            condition: 'report-delivered' as const,
            reportId: target.reportId,
            deliveryStatus: deliveredReports.has(`${target.sessionId}:${target.reportId}`)
              ? ('delivered' as const)
              : ('pending' as const),
          })
        }
        const reply = correlatedReplies.get(`${target.sessionId}:${target.correlationId}`)
        return Effect.succeed({
          condition: 'correlated-reply' as const,
          correlationId: target.correlationId,
          ...(reply
            ? {
                replyReportId: reply.reportId,
                replyToReportId: reply.replyToReportId,
                sourceSessionId: reply.sourceSessionId,
              }
            : {}),
        })
      },
    }),
  )
  const layer = SessionWaitServiceLive.pipe(
    Layer.provide(Layer.merge(repository, reportRepository)),
  )

  function waitForTarget(
    target: Extract<
      SessionWaitTarget,
      { readonly condition: 'report-delivered' | 'correlated-reply' }
    >,
    timeoutMs: number,
  ) {
    return Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SessionWaitService
        return yield* service.wait({
          request: {
            contractVersion: 2,
            requestId: 'report-wait-request',
            query: { operation: 'wait', targets: [target], timeoutMs },
          },
        })
      }).pipe(Effect.provide(layer)),
    )
  }

  function waitForIdleAfter(sessionId: string, timeoutMs: number, after: SessionHostEventCursor) {
    return Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SessionWaitService
        return yield* service.wait({
          request: {
            contractVersion: 2,
            requestId: 'wait-after-request',
            query: {
              operation: 'wait',
              targets: [{ sessionId, condition: 'idle' }],
              timeoutMs,
              after,
            },
          },
        })
      }).pipe(Effect.provide(layer)),
    )
  }

  function waitForIdle(
    sessionId: string,
    timeoutMs: number,
    resolveObservationAuthority?: () => Promise<undefined>,
    signal?: AbortSignal,
  ) {
    return Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SessionWaitService
        return yield* service.wait({
          ...(resolveObservationAuthority ? { resolveObservationAuthority } : {}),
          ...(signal ? { signal } : {}),
          request: {
            contractVersion: 2,
            requestId: 'wait-request',
            query: {
              operation: 'wait',
              targets: [{ sessionId, condition: 'idle' }],
              timeoutMs,
            },
          },
        })
      }).pipe(Effect.provide(layer)),
    )
  }

  function waitForExport(
    sessionId: string,
    exportOperationId: string,
    timeoutMs: number,
    resolveObservationAuthority?: () => Promise<undefined>,
    signal?: AbortSignal,
  ) {
    return Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SessionWaitService
        return yield* service.waitForExport({
          ...(resolveObservationAuthority ? { resolveObservationAuthority } : {}),
          ...(signal ? { signal } : {}),
          request: {
            contractVersion: 2,
            requestId: 'export-wait-request',
            query: {
              operation: 'exports-wait',
              sessionId,
              exportOperationId,
              timeoutMs,
            },
          },
        })
      }).pipe(Effect.provide(layer)),
    )
  }

  return {
    states,
    exportStatuses,
    deliveredReports,
    correlatedReplies,
    eventHub,
    liveness,
    waitForIdle,
    waitForIdleAfter,
    waitForExport,
    waitForTarget,
    statusReads: () => statusReads,
    close: () => {
      releaseRuntime()
      eventHub.close()
      liveness.close()
    },
  }
}

export type SessionWaitTestHarness = ReturnType<typeof createSessionWaitTestHarness>
