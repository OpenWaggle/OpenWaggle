import { hivePendingRequestOf } from '@shared/domain/hive-next-actor'
import type {
  AgentLoopInteraction,
  AgentLoopUsageLimitPause,
} from '@shared/types/agent-loop-interaction'
import type { DesktopNotificationTarget } from '@shared/types/desktop-notification'
import type { HivePendingRequest } from '@shared/types/hive-next-actor'
import * as Effect from 'effect/Effect'
import type {
  DesktopNotificationFactsShape,
  DesktopNotificationSessionFacts,
} from '../../ports/desktop-notification-facts'
import {
  type DesktopNotificationLedger,
  sessionNotificationTarget,
} from './desktop-notification-ledger'

export interface WaitingUsageLimitSession {
  readonly sessionId: string
  readonly interactionId: string
  readonly createdAt: number
  readonly pause: AgentLoopUsageLimitPause
}

interface StrongestSessionRequest {
  readonly request: HivePendingRequest
  readonly interaction: AgentLoopInteraction
}

export interface NeedsYouReconcileContext {
  readonly facts: DesktopNotificationFactsShape
  readonly ledger: DesktopNotificationLedger
  readonly waiting: Map<string, Map<string, WaitingUsageLimitSession>>
  readonly providerOf: Map<string, string>
  readonly interactionPreview: (interaction: AgentLoopInteraction) => string
  readonly needsYouReason: (request: HivePendingRequest) => 'awaiting-approval' | 'awaiting-answer'
  readonly usageLimitPauseOf: (interaction: AgentLoopInteraction) => AgentLoopUsageLimitPause | null
  readonly usageLimitTarget: (
    provider: string,
    sessionId: string | null,
  ) => DesktopNotificationTarget
  readonly showUsageLimit: (provider: string, occurredAt: number) => Effect.Effect<void, unknown>
}

export function sortedWaitingGroup(group: ReadonlyMap<string, WaitingUsageLimitSession>) {
  return [...group.values()].sort(
    (left, right) =>
      left.createdAt - right.createdAt || left.interactionId.localeCompare(right.interactionId),
  )
}

function sameUsageLimitGroup(
  previous: ReadonlyMap<string, WaitingUsageLimitSession> | undefined,
  next: ReadonlyMap<string, WaitingUsageLimitSession>,
) {
  if (!previous) return false
  const prevSorted = sortedWaitingGroup(previous)
  const nextSorted = sortedWaitingGroup(next)
  if (prevSorted[0]?.sessionId !== nextSorted[0]?.sessionId) return false
  const prevSessions = new Set(prevSorted.map((entry) => entry.sessionId))
  const nextSessions = new Set(nextSorted.map((entry) => entry.sessionId))
  if (prevSessions.size !== nextSessions.size) return false
  for (const sessionId of nextSessions) {
    if (!prevSessions.has(sessionId)) return false
  }
  return true
}

function partitionInteractions(
  interactions: readonly AgentLoopInteraction[],
  usageLimitPauseOf: (interaction: AgentLoopInteraction) => AgentLoopUsageLimitPause | null,
) {
  const strongestBySession = new Map<string, StrongestSessionRequest>()
  const usageLimitEntries: WaitingUsageLimitSession[] = []
  for (const interaction of interactions) {
    const request = hivePendingRequestOf(interaction)
    if (request === null) continue
    const sessionId = String(interaction.sessionId)
    const pause = usageLimitPauseOf(interaction)
    if (pause !== null) {
      usageLimitEntries.push({
        sessionId,
        interactionId: interaction.interactionId,
        createdAt: interaction.createdAt,
        pause,
      })
      continue
    }
    const existing = strongestBySession.get(sessionId)
    if (!existing || (existing.request !== 'approval' && request === 'approval')) {
      strongestBySession.set(sessionId, { request, interaction })
    }
  }
  return { strongestBySession, usageLimitEntries }
}

type ReadSession = (
  sessionId: string,
) => Effect.Effect<DesktopNotificationSessionFacts | null, Error>

function reconcileSessionRequests(
  context: NeedsYouReconcileContext,
  strongestBySession: ReadonlyMap<string, StrongestSessionRequest>,
  readSession: ReadSession,
  occurredAt: number,
) {
  return Effect.gen(function* () {
    const activeSessionIds = new Set<string>()
    for (const [sessionId, entry] of strongestBySession) {
      const session = yield* readSession(sessionId)
      if (!session || session.archived) continue
      activeSessionIds.add(sessionId)
      const reason = context.needsYouReason(entry.request)
      const target = sessionNotificationTarget(sessionId)
      const standing = context.ledger.get(target)
      if (standing?.category === 'needs-you' && standing.reason === reason) continue
      yield* context.ledger.show({
        target,
        candidate: { category: 'needs-you', reason },
        subject: { sessionId, projectPath: session.projectPath },
        title: session,
        preview: context.interactionPreview(entry.interaction),
        occurredAt,
      })
    }

    for (const notification of context.ledger.list()) {
      if (
        notification.target.kind === 'session' &&
        notification.category === 'needs-you' &&
        notification.reason !== 'stuck' &&
        !activeSessionIds.has(notification.target.sessionId)
      ) {
        yield* context.ledger.withdraw(notification.target)
      }
    }
  })
}

function reconcileUsageLimitGroups(
  context: NeedsYouReconcileContext,
  usageLimitEntries: readonly WaitingUsageLimitSession[],
  readSession: ReadSession,
  occurredAt: number,
) {
  return Effect.gen(function* () {
    const nextWaiting = new Map<string, Map<string, WaitingUsageLimitSession>>()
    const nextProviderOf = new Map<string, string>()
    for (const entry of usageLimitEntries) {
      const session = yield* readSession(entry.sessionId)
      if (!session || session.archived) continue
      const group =
        nextWaiting.get(entry.pause.provider) ?? new Map<string, WaitingUsageLimitSession>()
      group.set(entry.interactionId, entry)
      nextWaiting.set(entry.pause.provider, group)
      nextProviderOf.set(entry.interactionId, entry.pause.provider)
    }

    const previousWaiting = new Map<string, Map<string, WaitingUsageLimitSession>>()
    for (const [provider, group] of context.waiting) {
      previousWaiting.set(provider, new Map(group))
    }
    context.waiting.clear()
    for (const [provider, group] of nextWaiting) {
      context.waiting.set(provider, group)
    }
    context.providerOf.clear()
    for (const [interactionId, provider] of nextProviderOf) {
      context.providerOf.set(interactionId, provider)
    }

    const providers = new Set<string>([...previousWaiting.keys(), ...context.waiting.keys()])
    for (const notification of context.ledger.list()) {
      if (notification.target.kind === 'usage-limit') {
        providers.add(notification.target.provider)
      }
    }
    for (const provider of providers) {
      const nextGroup = context.waiting.get(provider)
      if (!nextGroup || nextGroup.size === 0) {
        yield* context.ledger.withdraw(context.usageLimitTarget(provider, null))
        continue
      }
      const standing = context.ledger.get(context.usageLimitTarget(provider, null))
      if (standing !== null && sameUsageLimitGroup(previousWaiting.get(provider), nextGroup)) {
        continue
      }
      yield* context.showUsageLimit(provider, occurredAt)
    }
  })
}

/**
 * Reconciles standing Needs you notifications against the broker's canonical pending requests
 * after missed Host events. Unchanged notices are skipped so their revision stays stable and
 * sounds or toasts do not replay.
 */
export function reconcileNeedsYouNotices(
  context: NeedsYouReconcileContext,
  interactions: readonly AgentLoopInteraction[],
  occurredAt: number,
) {
  return Effect.gen(function* () {
    const sessionCache = new Map<string, DesktopNotificationSessionFacts | null>()
    const readSession: ReadSession = (sessionId) => {
      if (sessionCache.has(sessionId)) {
        return Effect.succeed(sessionCache.get(sessionId) ?? null)
      }
      return context.facts.session(sessionId).pipe(
        Effect.tap((session) =>
          Effect.sync(() => {
            sessionCache.set(sessionId, session)
          }),
        ),
      )
    }
    const { strongestBySession, usageLimitEntries } = partitionInteractions(
      interactions,
      context.usageLimitPauseOf,
    )
    yield* reconcileSessionRequests(context, strongestBySession, readSession, occurredAt)
    yield* reconcileUsageLimitGroups(context, usageLimitEntries, readSession, occurredAt)
  })
}
