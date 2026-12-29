import { FollowUpId, ReportCorrelationId, ReportId, RunId, SessionId } from '@shared/types/brand'
import type { VisualizationCheckResult } from '@shared/types/inline-visualization-check'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import type {
  SessionControlRunIntent,
  SessionControlSessionState,
} from '../../domain/session-control/message-aggregate'
import {
  activateStartingRun,
  settleAndScheduleNextFollowUp,
} from '../../domain/session-control/run-lifecycle'
import {
  InlineVisualizationCheck,
  type VisualizationCheckInput,
} from '../../ports/inline-visualization-check'
import { InlineVisualizationService } from '../../ports/inline-visualization-service'
import { SessionControlIdentityService } from '../../ports/session-control-identity-service'
import { SessionControlRepository } from '../../ports/session-control-repository'
import { SessionControlRunExecutor } from '../../ports/session-control-run-executor'
import { SessionControlRunLifecycleRepository } from '../../ports/session-control-run-lifecycle-repository'
import { SessionOrchestrationUpdateDeliveryService } from '../../ports/session-orchestration-update-delivery-service'
import { SessionRepository } from '../../ports/session-repository'
import { SettingsService } from '../../services/settings-service'
import type { VisualizationCheckRequest } from '../visualization-check-request'
import { unusedCommandDependencies } from './session-control-command-test-layer'

export const SESSION = SessionId('session-viz')
export const SOURCE = '/work/chart.html'
export const OTHER_SOURCE = '/work/map.html'
export const CONTENTS = '<main>chart</main>'
export const REPLY = `Here it is.\nvisualize{"path":"${SOURCE}","title":"Revenue chart"}`

function result(status: VisualizationCheckResult['status']) {
  return {
    status,
    sourceSha256: 'a'.repeat(64),
    findings:
      status === 'failed'
        ? [
            {
              severity: 'failure' as const,
              code: 'uncaught-error',
              message: 'Chart is not defined',
            },
          ]
        : [],
    errors: [],
    renders: [],
    browser: { state: status === 'static-only' ? ('installing' as const) : ('ready' as const) },
  } satisfies VisualizationCheckResult
}

export function harness(
  input: {
    readonly checkResult?: VisualizationCheckResult['status']
    readonly alreadyChecked?: boolean
    readonly withoutCheck?: boolean
    readonly queueRunning?: boolean
    readonly unavailableReason?:
      | 'missing'
      | 'invalid-path'
      | 'too-large'
      | 'read-failed'
      | 'session-missing'
  } = {},
) {
  let state: SessionControlSessionState = {
    sessionId: SESSION,
    revision: 1,
    run: input.queueRunning ? { state: 'active', runId: RunId('run-busy') } : { state: 'idle' },
    followUpQueue: { state: 'running', revision: 0, items: [] },
  }
  const checked: VisualizationCheckInput[] = []
  const wasCheckedQueries: string[] = []
  const executed: SessionControlRunIntent[] = []
  const mutations: string[] = []
  const settleRequests: VisualizationCheckRequest[] = []
  const ran = Promise.withResolvers<void>()
  const runIds = [RunId('run-fix'), RunId('run-after-fix')]
  const check = Layer.succeed(InlineVisualizationCheck, {
    check: (checkInput) =>
      Effect.sync(() => {
        checked.push(checkInput)
        return result(input.checkResult ?? 'clean')
      }),
    wasChecked: (query) =>
      Effect.sync(() => {
        wasCheckedQueries.push(query.sourceSha256)
        return input.alreadyChecked === true
      }),
  })
  const layer = Layer.mergeAll(
    unusedCommandDependencies(),
    input.withoutCheck ? Layer.empty : check,
    Layer.succeed(
      SessionRepository,
      fromPartial({
        listByIds: () => Effect.succeed([{ id: SESSION, projectPath: '/work' }]),
      }),
    ),
    Layer.succeed(
      InlineVisualizationService,
      fromPartial({
        prepareSession: () => Effect.succeed('/store'),
        readSource: () =>
          input.unavailableReason === undefined
            ? Effect.succeed({
                status: 'loaded' as const,
                contents: CONTENTS,
                sizeBytes: CONTENTS.length,
              })
            : Effect.succeed({
                status: 'unavailable' as const,
                reason: input.unavailableReason,
              }),
      }),
    ),
    Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) })),
    Layer.succeed(SessionControlRepository, {
      executeMutation: (mutation) =>
        Effect.sync(() => {
          mutations.push(`${mutation.callerId}:${mutation.request.command.operation}`)
          const decision = mutation.decide(state)
          if (decision.accepted) state = decision.state
          return { replayed: false, outcome: decision.outcome }
        }),
    }),
    Layer.succeed(SessionControlIdentityService, {
      nextRunId: Effect.sync(() => {
        const runId = runIds.shift()
        if (!runId) throw new Error('No Run identity available.')
        return runId
      }),
      nextFollowUpId: Effect.succeed(FollowUpId('follow-up-fix')),
      nextReportId: Effect.succeed(ReportId('report-unused')),
      nextReportCorrelationId: Effect.succeed(ReportCorrelationId('correlation-unused')),
      now: Effect.succeed(5_000),
    }),
    Layer.succeed(SessionControlRunLifecycleRepository, {
      activate: ({ runId }) =>
        Effect.sync(() => {
          const activated = activateStartingRun(state, runId)
          if (!activated.accepted) return activated
          if (state.run.state !== 'starting') throw new Error('Missing starting Run intent.')
          const { intent } = state.run
          state = activated.state
          return { accepted: true, stateRevision: state.revision, intent }
        }),
      settle: ({ runId, nextRunId }) =>
        Effect.sync(() => {
          const settled = settleAndScheduleNextFollowUp(state, runId, nextRunId)
          if (!settled.accepted) return settled
          state = settled.state
          return { accepted: true, stateRevision: state.revision }
        }),
      recoverHostLoss: Effect.succeed([]),
    }),
    Layer.succeed(SessionControlRunExecutor, {
      execute: ({ intent }) =>
        Effect.sync(() => {
          executed.push(intent)
          ran.resolve()
          return { terminalStatus: 'completed' as const, terminalEventAt: 6_000 }
        }),
    }),
    Layer.succeed(SessionOrchestrationUpdateDeliveryService, {
      deliverPendingToActiveRun: () => Effect.succeed(false),
      deliverPendingSpecificationsToActiveRun: () => Effect.succeed(false),
    }),
  )
  return {
    layer,
    checked,
    wasCheckedQueries,
    executed,
    mutations,
    settleRequests,
    ran: ran.promise,
    queue: () => state.followUpQueue.items,
  }
}
