import { FollowUpId, ReportCorrelationId, ReportId, RunId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SessionControlIdentityService } from '../ports/session-control-identity-service'

export const SessionControlIdentityServiceLive = Layer.succeed(SessionControlIdentityService, {
  nextRunId: Effect.sync(() => RunId(globalThis.crypto.randomUUID())),
  nextFollowUpId: Effect.sync(() => FollowUpId(globalThis.crypto.randomUUID())),
  nextReportId: Effect.sync(() => ReportId(globalThis.crypto.randomUUID())),
  nextReportCorrelationId: Effect.sync(() => ReportCorrelationId(globalThis.crypto.randomUUID())),
  now: Effect.sync(() => Date.now()),
})
