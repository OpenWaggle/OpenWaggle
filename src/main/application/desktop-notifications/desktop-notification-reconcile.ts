import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import type { SessionHostEventPayload } from '@shared/types/session-host-event'
import * as Effect from 'effect/Effect'
import { durableSessionRunId } from '../../domain/session-control/root-session-project-reach'
import type { DesktopNotificationFactsShape } from '../../ports/desktop-notification-facts'
import type { DesktopNotificationLedger } from './desktop-notification-ledger'
import type { NeedsYouNotices } from './needs-you-notices'
import type { ReadyToReadAfterWorkers } from './ready-to-read-after-workers'

/** Settled Runs remembered so a Run is never announced twice; old ones are forgotten. */
const NOTIFIED_RUN_MEMORY = 512
const AGENT_ERROR_RUN_PREFIX = 'agent-error:'

export type StateChangedPayload = Extract<
  SessionHostEventPayload,
  { readonly kind: 'session-state-changed' }
>

export function normalizedNotificationRunKey(runId: string) {
  return runId.startsWith(AGENT_ERROR_RUN_PREFIX)
    ? `${AGENT_ERROR_RUN_PREFIX}${durableSessionRunId(runId.slice(AGENT_ERROR_RUN_PREFIX.length))}`
    : durableSessionRunId(runId)
}

/** Tracks claimed Run ids (normalized via `durableSessionRunId`) with bounded FIFO memory. */
export class NotifiedRunTracker {
  private readonly claimed = new Set<string>()

  has(runId: string) {
    return this.claimed.has(normalizedNotificationRunKey(runId))
  }

  claim(runId: string) {
    const key = normalizedNotificationRunKey(runId)
    if (this.claimed.has(key)) return false
    this.claimed.add(key)
    if (this.claimed.size > NOTIFIED_RUN_MEMORY) {
      const oldest = this.claimed.values().next()
      if (!oldest.done) this.claimed.delete(oldest.value)
    }
    return true
  }
}

export interface DesktopNotificationReconcileInput {
  readonly pendingInteractions: readonly AgentLoopInteraction[]
  readonly settledSince: number
  readonly now: number
}

export interface DesktopNotificationReconcileCounts {
  readonly pendingInteractions: number
  readonly settledRuns: number
  readonly settledRunsReplayed: number
  readonly standingWithdrawn: number
}

export interface DesktopNotificationReconcileContext {
  readonly facts: DesktopNotificationFactsShape
  readonly ledger: DesktopNotificationLedger
  readonly needsYou: NeedsYouNotices
  readonly readyToRead: ReadyToReadAfterWorkers
  readonly claimedRuns: NotifiedRunTracker
  readonly clearCachedPreviews: () => void
  readonly replayStateChanged: (
    payload: StateChangedPayload,
    occurredAt: number,
  ) => Effect.Effect<void, unknown>
}

/**
 * Reconciles Desktop notifications against canonical Host state after missed events: pending
 * interactions (without re-notifying unchanged standing notices), settled Runs since the lookback
 * window, held Ready to read entries, and standing Session notices for archived, deleted, or
 * visited Sessions.
 */
export function reconcileDesktopNotifications(
  context: DesktopNotificationReconcileContext,
  input: DesktopNotificationReconcileInput,
) {
  return Effect.gen(function* () {
    context.clearCachedPreviews()
    yield* context.needsYou.reconcile(input.pendingInteractions, input.now)

    const settledRuns = yield* context.facts.settledRunsSince(input.settledSince)
    let settledRunsReplayed = 0
    for (const settled of settledRuns) {
      if (context.claimedRuns.has(settled.runId)) continue
      if (settled.terminalStatus === 'completed') {
        const latest = yield* context.facts.latestRun(settled.sessionId)
        if (latest !== null && latest.runId !== durableSessionRunId(settled.runId)) {
          context.claimedRuns.claim(settled.runId)
          continue
        }
      }
      yield* context.replayStateChanged(
        {
          kind: 'session-state-changed',
          sessionId: settled.sessionId,
          stateRevision: 0,
          operation: 'run-settled',
          runId: settled.runId,
          terminalStatus: settled.terminalStatus,
          ...(settled.hiveWake ? { hiveWake: true as const } : {}),
        },
        settled.updatedAt,
      )
      settledRunsReplayed += 1
    }

    yield* context.readyToRead.reconcileHeld(input.now)

    let standingWithdrawn = 0
    for (const notification of context.ledger.list()) {
      if (notification.target.kind !== 'session') continue
      const { sessionId } = notification.target
      const session = yield* context.facts.session(sessionId)
      if (!session || session.archived) {
        context.readyToRead.drop(sessionId)
        yield* context.ledger.withdraw(notification.target)
        standingWithdrawn += 1
        continue
      }
      const before = context.ledger.get(notification.target)
      yield* context.ledger.withdrawIfVisited(sessionId)
      if (before !== null && context.ledger.get(notification.target) === null) {
        standingWithdrawn += 1
      }
    }

    return {
      pendingInteractions: input.pendingInteractions.length,
      settledRuns: settledRuns.length,
      settledRunsReplayed,
      standingWithdrawn,
    } satisfies DesktopNotificationReconcileCounts
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning('Desktop notifications could not reconcile Host state', cause).pipe(
        Effect.as({
          pendingInteractions: input.pendingInteractions.length,
          settledRuns: 0,
          settledRunsReplayed: 0,
          standingWithdrawn: 0,
        } satisfies DesktopNotificationReconcileCounts),
      ),
    ),
  )
}
