import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import type { DesktopNotification } from '@shared/types/desktop-notification'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestAgentLoopInteraction } from '../../application/agent-loop-interaction-broker'
import { listOutstandingDesktopNotifications } from '../../application/desktop-notifications/desktop-notification-registry'
import {
  durableSessionRunId,
  requestedWaggleRunId,
} from '../../domain/session-control/root-session-project-reach'
import {
  DesktopNotificationFacts,
  type DesktopNotificationLatestRun,
  type DesktopNotificationRunFacts,
  type DesktopNotificationSessionFacts,
  type DesktopNotificationSettledRun,
} from '../../ports/desktop-notification-facts'
import { DesktopNotificationHostPresenter } from '../../ports/desktop-notification-host-presenter'
import { SettingsService } from '../../services/settings-service'
import { runDesktopNotificationsBackground } from '../desktop-notification-background'
import { publishSessionHostEvent } from '../session-host-events'
import {
  approvalInteraction,
  createResyncTestContext,
  type Deferred,
  deferred,
  makeNotificationFacts,
  makeSession,
  makeSettingsService,
  parkInteraction,
  publishRunSettled,
} from './host-event-subscriber-resync.test-support'

const ctx = createResyncTestContext()

afterEach(async () => {
  await ctx.cleanupAll()
})

describe('desktop-notification-background resynchronization (#692)', () => {
  it('recovers via cursor replay without canonical scan when still in window', async () => {
    const { eventHub } = ctx.setupEventRuntime({
      subscriberCapacity: 8,
      subscriberByteCapacity: 4_096,
      subscriberAggregateByteCapacity: 2_048,
      replayCapacity: 64,
    })

    let blockSessionRead: Deferred | null = null
    let settledRunsCalls = 0
    const facts = makeNotificationFacts({
      session: (id) =>
        Effect.promise(async () => {
          if (id === 'blocker' && blockSessionRead) await blockSessionRead.promise
          return makeSession(id)
        }),
      settledRunsSince: () =>
        Effect.sync(() => {
          settledRunsCalls += 1
          return []
        }),
    })

    await ctx.startScoped(
      runDesktopNotificationsBackground.pipe(
        Effect.provideService(DesktopNotificationFacts, facts),
        Effect.provideService(DesktopNotificationHostPresenter, {
          show: () => {},
          withdraw: () => {},
        }),
        Effect.provideService(SettingsService, makeSettingsService()),
      ),
    )

    const peer = eventHub.subscribeAfter(eventHub.cursor(), () => true)
    expect(peer.status).toBe('ready')
    if (peer.status !== 'ready') return
    publishSessionHostEvent(
      fromPartial<SessionHostEventPayload>({
        kind: 'session-transport',
        sessionId: 'noise',
        event: { type: 'tool_execution_end', result: 'y'.repeat(1_700) },
      }),
    )

    blockSessionRead = deferred()
    publishRunSettled('blocker', 'run-blocker', 1)
    await new Promise((resolve) => setTimeout(resolve, 10))
    publishRunSettled('replayed-root', 'run-replayed', 2)

    peer.subscription.close()
    blockSessionRead.resolve()

    await vi.waitFor(() => {
      expect(listOutstandingDesktopNotifications().map((n) => n.id)).toEqual([
        'session:blocker',
        'session:replayed-root',
      ])
    })
    expect(settledRunsCalls).toBe(0)
  })

  it('reloads canonical state on expired cursor without re-notifying unchanged Needs you', async () => {
    const { eventHub } = ctx.setupEventRuntime({ subscriberCapacity: 2, replayCapacity: 2 })

    const sessions: Record<string, DesktopNotificationSessionFacts> = {
      blocker: makeSession('blocker'),
      stay: makeSession('stay'),
      resolved: makeSession('resolved'),
      missedNeedsYou: makeSession('missedNeedsYou'),
      visited: makeSession('visited'),
      archived: makeSession('archived'),
      ulStay: makeSession('ulStay'),
      rootSettled: makeSession('rootSettled'),
      rootSuperseded: makeSession('rootSuperseded'),
      rootWaggle: makeSession('rootWaggle'),
      rootHeld: makeSession('rootHeld'),
      workerHeld: makeSession('workerHeld', {
        parentSessionId: 'rootHeld',
        parentTitle: 'Title rootHeld',
      }),
      workerStuck: makeSession('workerStuck', {
        parentSessionId: 'rootHeld',
        parentTitle: 'Title rootHeld',
      }),
    }
    const personRun: DesktopNotificationRunFacts = {
      originCallerId: 'gui:local-user',
      scheduledTaskPolicy: null,
    }
    const visits: Record<string, number> = {}
    const latestRuns: Record<string, DesktopNotificationLatestRun> = {}
    const settledRuns: DesktopNotificationSettledRun[] = []
    let stuckWorkers: string[] = []
    let workersRunning = true
    let blockBlocker: Deferred | null = null
    let initialStuckScanned = false

    const facts = makeNotificationFacts({
      session: (id) =>
        Effect.promise(async () => {
          if (id === 'blocker' && blockBlocker) await blockBlocker.promise
          return sessions[id] ?? null
        }),
      run: (_sessionId, runId) => Effect.succeed(durableSessionRunId(runId) ? personRun : null),
      hiveRootSessionId: (id) => Effect.succeed(sessions[id]?.parentSessionId ?? id),
      hiveActivity: (root) =>
        Effect.succeed({
          rootRunning: false,
          workersRunning: root === 'rootHeld' ? workersRunning : false,
          wakeComing: false,
          limitedWakeComing: false,
          runStartedWhileWorkersRan: false,
        }),
      latestRun: (id) => Effect.succeed(latestRuns[id] ?? null),
      lastVisitedAt: (id) => Effect.succeed(visits[id] ?? null),
      stuckWorkerIds: () =>
        Effect.sync(() => {
          initialStuckScanned = true
          return [...stuckWorkers]
        }),
      settledRunsSince: (since) =>
        Effect.sync(() => settledRuns.filter((run) => run.updatedAt >= since)),
    })

    await ctx.startScoped(
      runDesktopNotificationsBackground.pipe(
        Effect.provideService(DesktopNotificationFacts, facts),
        Effect.provideService(DesktopNotificationHostPresenter, {
          show: () => {},
          withdraw: () => {},
        }),
        Effect.provideService(SettingsService, makeSettingsService()),
      ),
    )

    await vi.waitFor(() => expect(initialStuckScanned).toBe(true))

    const waitForNotice = (id: string) =>
      vi.waitFor(() => {
        expect(listOutstandingDesktopNotifications().some((n) => n.id === id)).toBe(true)
      })
    const resolvedController = new AbortController()
    parkInteraction(approvalInteraction('stay', 'int-stay', 10, 'echo stay'))
    await waitForNotice('session:stay')
    requestAgentLoopInteraction({
      interaction: fromPartial<AgentLoopInteraction>({
        kind: 'input',
        interactionId: 'int-resolved',
        sessionId: SessionId('resolved'),
        runId: 'run-resolved',
        createdAt: 11,
        title: 'Question?',
      }),
      signal: resolvedController.signal,
      onEvent: (event) => {
        if (event.type === 'agent_interaction_request') {
          publishSessionHostEvent({ kind: 'session-transport', sessionId: 'resolved', event })
        }
      },
    }).catch(() => {})
    await waitForNotice('session:resolved')
    parkInteraction(
      fromPartial<AgentLoopInteraction>({
        kind: 'confirm',
        interactionId: 'int-ul-stay',
        sessionId: SessionId('ulStay'),
        runId: 'run-ul-stay',
        createdAt: 12,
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
      }),
    )
    await waitForNotice('usage-limit:openai-codex')

    for (const [sessionId, runId] of [
      ['visited', 'run-visited'],
      ['archived', 'run-archived'],
      ['rootWaggle', requestedWaggleRunId('run-waggle')],
    ] as const) {
      publishRunSettled(sessionId, runId)
      await waitForNotice(`session:${sessionId}`)
    }
    publishRunSettled('rootHeld', 'run-held')
    await new Promise((resolve) => setTimeout(resolve, 20))

    const byId = () =>
      new Map<string, DesktopNotification>(
        listOutstandingDesktopNotifications().map((n) => [n.id, n]),
      )
    const stayRevBefore = byId().get('session:stay')?.revision
    const ulRevBefore = byId().get('usage-limit:openai-codex')?.revision
    const waggleRevBefore = byId().get('session:rootWaggle')?.revision

    blockBlocker = deferred()
    publishRunSettled('blocker', 'run-blocker')
    await new Promise((resolve) => setTimeout(resolve, 10))
    for (let i = 0; i < 6; i += 1) {
      publishSessionHostEvent({
        kind: 'session-list-changed',
        sessionId: `burst-${i}`,
        change: 'updated',
        catalogOnly: true,
      })
    }

    resolvedController.abort()
    requestAgentLoopInteraction({
      interaction: approvalInteraction('missedNeedsYou', 'int-missed', 20, 'rm'),
      onEvent: () => {},
    }).catch(() => {})
    stuckWorkers = ['workerStuck']
    workersRunning = false
    visits.visited = Date.now() + 10_000
    sessions.archived = makeSession('archived', { archived: true })
    latestRuns.rootSuperseded = { runId: 'run-newer', status: 'active', hiveWake: false }
    const now = Date.now()
    settledRuns.push(
      {
        sessionId: 'rootWaggle',
        runId: 'run-waggle',
        terminalStatus: 'completed',
        hiveWake: false,
        updatedAt: now,
      },
      {
        sessionId: 'rootSettled',
        runId: 'run-missed',
        terminalStatus: 'completed',
        hiveWake: false,
        updatedAt: now,
      },
      {
        sessionId: 'rootSuperseded',
        runId: 'run-superseded',
        terminalStatus: 'completed',
        hiveWake: false,
        updatedAt: now,
      },
    )

    blockBlocker.resolve()

    await vi.waitFor(() => {
      const current = byId()
      expect(current.get('session:missedNeedsYou')?.reason).toBe('awaiting-approval')
      expect(current.get('session:workerStuck')?.reason).toBe('stuck')
      expect(current.get('session:rootSettled')?.reason).toBe('completed')
      expect(current.get('session:rootHeld')?.reason).toBe('completed')
      expect(current.has('session:resolved')).toBe(false)
      expect(current.has('session:visited')).toBe(false)
      expect(current.has('session:archived')).toBe(false)
    })

    const finalMap = byId()
    expect(finalMap.get('session:stay')?.revision).toBe(stayRevBefore)
    expect(finalMap.get('usage-limit:openai-codex')?.revision).toBe(ulRevBefore)
    expect(finalMap.get('session:rootWaggle')?.revision).toBe(waggleRevBefore)
    expect(finalMap.has('session:rootSuperseded')).toBe(false)
    expect(eventHub.subscriberCount()).toBe(1)
  })
})
