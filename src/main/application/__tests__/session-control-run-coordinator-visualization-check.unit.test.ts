import { FollowUpId, ReportCorrelationId, ReportId, RunId, SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import type { SessionControlRunIntent } from '../../domain/session-control/message-aggregate'
import { SessionControlIdentityService } from '../../ports/session-control-identity-service'
import {
  type SessionControlRunExecutionResult,
  SessionControlRunExecutor,
} from '../../ports/session-control-run-executor'
import { SessionControlRunLifecycleRepository } from '../../ports/session-control-run-lifecycle-repository'
import { SessionOrchestrationUpdateDeliveryService } from '../../ports/session-orchestration-update-delivery-service'
import { coordinateSessionRuns } from '../session-control-run-coordinator'
import {
  installVisualizationCheckHandler,
  type VisualizationCheckRequest,
} from '../visualization-check-request'
import { NoSteeringLayer } from './agent-steering-test-layer'

const REFERENCE = 'visualize{"path":"/work/chart.html","title":"Revenue chart"}'

async function settleRun(input: {
  readonly execution: SessionControlRunExecutionResult
  readonly intent?: Partial<SessionControlRunIntent>
}) {
  const sessionId = SessionId('session-viz-check')
  const runId = RunId('run-viz-check')
  const order: string[] = []
  const requests: VisualizationCheckRequest[] = []
  const release = installVisualizationCheckHandler((request) => {
    order.push('check-requested')
    requests.push(request)
  })
  const layer = Layer.mergeAll(
    Layer.succeed(SessionControlIdentityService, {
      nextRunId: Effect.succeed(RunId('run-next')),
      nextFollowUpId: Effect.succeed(FollowUpId('follow-up-unused')),
      nextReportId: Effect.succeed(ReportId('report-unused')),
      nextReportCorrelationId: Effect.succeed(ReportCorrelationId('correlation-unused')),
      now: Effect.succeed(2000),
    }),
    Layer.succeed(SessionControlRunLifecycleRepository, {
      activate: () =>
        Effect.succeed({
          accepted: true as const,
          stateRevision: 1,
          intent: {
            text: 'Show me the revenue.',
            attachmentIds: [],
            callerId: 'local-user',
            acceptedAt: 1000,
            idempotencyKey: 'viz-check',
            ...input.intent,
          },
        }),
      settle: () =>
        Effect.sync(() => {
          order.push('settled')
          return { accepted: true, stateRevision: 2 }
        }),
      recoverHostLoss: Effect.succeed([]),
    }),
    Layer.succeed(SessionControlRunExecutor, { execute: () => Effect.succeed(input.execution) }),
    NoSteeringLayer,
    Layer.succeed(SessionOrchestrationUpdateDeliveryService, {
      deliverPendingToActiveRun: () => Effect.succeed(false),
      deliverPendingSpecificationsToActiveRun: () => Effect.succeed(false),
    }),
  )
  try {
    await Effect.runPromise(
      coordinateSessionRuns({ sessionId, startingRunId: runId }).pipe(Effect.provide(layer)),
    )
  } finally {
    release()
  }
  return { sessionId, runId, order, requests }
}

describe('Session Control Run coordinator asks the Host to check visualizations', () => {
  it('asks after settlement, for the Run’s caller, with the reply that referenced one', async () => {
    const reply = `Here it is.\n${REFERENCE}`
    const { order, requests, sessionId, runId } = await settleRun({
      execution: { terminalStatus: 'completed', finalResponse: reply },
    })

    expect(order).toEqual(['settled', 'check-requested'])
    expect(requests).toEqual([{ sessionId, runId, callerId: 'local-user', finalResponse: reply }])
  })

  it.each([
    {
      name: 'a reply with no reference',
      execution: { terminalStatus: 'completed' as const, finalResponse: 'Done.' },
    },
    { name: 'a Run with no reply', execution: { terminalStatus: 'completed' as const } },
    {
      name: 'a failed Run',
      execution: { terminalStatus: 'failed' as const, finalResponse: REFERENCE },
    },
  ])('asks for nothing after $name', async ({ execution }) => {
    const { requests } = await settleRun({ execution })

    expect(requests).toEqual([])
  })

  it('tells the Host which sources an automatic fix Run settled, even when it replied nothing', async () => {
    const visualizationCheck = {
      round: 1,
      sources: [{ sourcePath: '/work/chart.html', title: 'Revenue chart' }],
    }
    const { requests, sessionId, runId } = await settleRun({
      execution: { terminalStatus: 'interrupted' },
      intent: { visualizationCheck },
    })

    expect(requests).toEqual([
      { sessionId, runId, callerId: 'local-user', fixRun: visualizationCheck },
    ])
  })
})
