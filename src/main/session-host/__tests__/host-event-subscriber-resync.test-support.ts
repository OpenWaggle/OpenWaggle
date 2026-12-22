import { DEFAULT_DESKTOP_NOTIFICATION_SETTINGS } from '@shared/types/desktop-notification'
import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scope from 'effect/Scope'
import {
  clearAgentLoopInteractionBrokerForTests,
  requestAgentLoopInteraction,
} from '../../application/agent-loop-interaction-broker'
import {
  SessionHostEventHub,
  type SessionHostEventHubOptions,
} from '../../application/session-host-event-hub'
import { SessionHostLiveness } from '../../application/session-host-liveness'
import type {
  DesktopNotificationFactsShape,
  DesktopNotificationSessionFacts,
} from '../../ports/desktop-notification-facts'
import { DesktopNotificationFacts } from '../../ports/desktop-notification-facts'
import { DesktopNotificationHostPresenter } from '../../ports/desktop-notification-host-presenter'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { runDesktopNotificationsBackground } from '../desktop-notification-background'
import {
  installSessionHostEventRuntime,
  publishSessionHostEvent,
  subscribeSessionHostEvents,
} from '../session-host-events'

export interface Deferred {
  readonly promise: Promise<void>
  readonly resolve: () => void
}

export function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = res
  })
  return { promise, resolve } satisfies Deferred
}

export function makeSession(
  sessionId: string,
  overrides: Partial<DesktopNotificationSessionFacts> = {},
) {
  return {
    sessionId,
    title: `Title ${sessionId}`,
    projectPath: '/work/openwaggle',
    archived: false,
    parentSessionId: null,
    parentTitle: null,
    ...overrides,
  } satisfies DesktopNotificationSessionFacts
}

export function approvalInteraction(
  sessionId: string,
  interactionId: string,
  createdAt: number,
  message: string,
) {
  return fromPartial<AgentLoopInteraction>({
    kind: 'confirm',
    interactionId,
    sessionId: SessionId(sessionId),
    runId: `run-${sessionId}`,
    createdAt,
    title: 'Run bash',
    message,
    purpose: 'authorization',
  })
}

export function parkInteraction(interaction: AgentLoopInteraction) {
  const promise = requestAgentLoopInteraction({
    interaction,
    onEvent: (event) => {
      publishSessionHostEvent({
        kind: 'session-transport',
        sessionId: String(interaction.sessionId),
        event,
      })
    },
  })
  promise.catch(() => {})
}

export function makeNotificationFacts(overrides: Partial<DesktopNotificationFactsShape> = {}) {
  return {
    session: (id) => Effect.succeed(makeSession(id)),
    run: () => Effect.succeed({ originCallerId: 'gui:local-user', scheduledTaskPolicy: null }),
    hiveRootSessionId: (id) => Effect.succeed(id),
    hiveActivity: () =>
      Effect.succeed({
        rootRunning: false,
        workersRunning: false,
        wakeComing: false,
        limitedWakeComing: false,
        runStartedWhileWorkersRan: false,
      }),
    latestRun: () => Effect.succeed(null),
    activeWorkerRunCount: () => Effect.succeed(0),
    lastVisitedAt: () => Effect.succeed(null),
    stuckWorkerIds: () => Effect.succeed([]),
    runsInterruptedByHostLossSince: () => Effect.succeed([]),
    settledRunsSince: () => Effect.succeed([]),
    ...overrides,
  } satisfies DesktopNotificationFactsShape
}

export function settledRun(sessionId: string, runId: string, updatedAt: number) {
  return {
    sessionId,
    runId,
    terminalStatus: 'completed' as const,
    hiveWake: false,
    updatedAt,
  }
}

export function publishRunSettled(sessionId: string, runId: string, stateRevision = 1) {
  publishSessionHostEvent({
    kind: 'session-state-changed',
    sessionId,
    stateRevision,
    operation: 'run-settled',
    runId,
    terminalStatus: 'completed',
  })
}

export function usageLimitInteraction(sessionId: string, interactionId: string, createdAt: number) {
  return fromPartial<AgentLoopInteraction>({
    kind: 'confirm',
    interactionId,
    sessionId: SessionId(sessionId),
    runId: `run-${sessionId}`,
    createdAt,
    title: 'ChatGPT limit reached',
    message: 'Wait',
    purpose: 'user-input',
    usageLimit: {
      limit: 'usage-limit-reached',
      provider: 'openai-codex',
      providerName: 'ChatGPT',
      model: 'openai-codex/model',
      choices: [],
    },
  })
}

export function desktopNotificationsLayer(facts: DesktopNotificationFactsShape) {
  return runDesktopNotificationsBackground.pipe(
    Effect.provideService(DesktopNotificationFacts, facts),
    Effect.provideService(DesktopNotificationHostPresenter, {
      show: () => {},
      withdraw: () => {},
    }),
    Effect.provideService(SettingsService, makeSettingsService()),
  )
}

export function publishCatalogBurst(count: number, prefix = 'burst') {
  for (let i = 0; i < count; i += 1) {
    publishSessionHostEvent({
      kind: 'session-list-changed',
      sessionId: `${prefix}-${i}`,
      change: 'updated',
      catalogOnly: true,
    })
  }
}

export function makeSettingsService() {
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    desktopNotifications: DEFAULT_DESKTOP_NOTIFICATION_SETTINGS,
  }
  return fromPartial<SettingsServiceShape>({
    get: () => Effect.succeed(settings),
  })
}

export function createResyncTestContext() {
  const cleanups: (() => Promise<void> | void)[] = []

  const cleanupAll = async () => {
    clearAgentLoopInteractionBrokerForTests()
    while (cleanups.length > 0) {
      const cleanup = cleanups.pop()
      await cleanup?.()
    }
  }

  const setupEventRuntime = (options: SessionHostEventHubOptions = {}) => {
    const eventHub = new SessionHostEventHub(options)
    const liveness = new SessionHostLiveness({
      idleGracePeriodMs: 60_000,
      requestShutdown: () => {},
    })
    const releaseRuntime = installSessionHostEventRuntime({ eventHub, liveness })
    const published: SessionHostEventPayload[] = []
    const releaseObserver = subscribeSessionHostEvents((payload) => {
      published.push(payload)
    })
    cleanups.push(() => {
      releaseObserver()
      releaseRuntime()
      eventHub.close()
    })
    return { eventHub, liveness, published }
  }

  const startScoped = async (effect: Effect.Effect<void, unknown, Scope.Scope>) => {
    const scope = Effect.runSync(Scope.make())
    cleanups.push(() => Effect.runPromise(Scope.close(scope, Exit.void)))
    await Effect.runPromise(effect.pipe(Effect.provideService(Scope.Scope, scope)))
    return scope
  }

  return { cleanupAll, setupEventRuntime, startScoped }
}
