import { DelegationId, DerivedGrantId, RunId, SessionId, WorkspaceId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { SessionLifecycleIdentityService } from '../ports/session-lifecycle-identity-service'

export const SessionLifecycleIdentityServiceLive = Layer.succeed(SessionLifecycleIdentityService, {
  nextSessionId: Effect.sync(() => SessionId(globalThis.crypto.randomUUID())),
  nextRunId: Effect.sync(() => RunId(globalThis.crypto.randomUUID())),
  nextWorkspaceId: Effect.sync(() => WorkspaceId(globalThis.crypto.randomUUID())),
  nextDelegationId: Effect.sync(() => DelegationId(globalThis.crypto.randomUUID())),
  nextDerivedGrantId: Effect.sync(() => DerivedGrantId(globalThis.crypto.randomUUID())),
  now: Effect.sync(() => Date.now()),
})
