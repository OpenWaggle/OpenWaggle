import { usageLimitNotice } from '@shared/domain/usage-limit-pause'
import type {
  AgentLoopInteraction,
  AgentLoopUsageLimitPause,
} from '@shared/types/agent-loop-interaction'
import type { DesktopNotificationTarget } from '@shared/types/desktop-notification'
import * as Effect from 'effect/Effect'
import type { DesktopNotificationLedger } from './desktop-notification-ledger'

const NEEDS_YOU_USAGE_LIMIT = { category: 'needs-you', reason: 'usage-limit' } as const

interface WaitingSession {
  readonly sessionId: string
  readonly interactionId: string
  readonly createdAt: number
  readonly pause: AgentLoopUsageLimitPause
}

/** A usage-limit pause, the request a Run parks when a provider's limit stopped it (ADR 0091). */
export function usageLimitPauseOf(interaction: AgentLoopInteraction) {
  return interaction.kind === 'confirm' ? (interaction.usageLimit ?? null) : null
}

/**
 * One Desktop notification per provider limit, not one per Session (ADR 0091): every Run the same
 * provider's limit pauses joins one notice, "OpenAI limit reached, resets 14:32" with "3 Sessions
 * waiting", which counts each Session as it joins and is withdrawn once none waits. A click opens
 * the Session that waited first, where the docked card lists the others.
 */
export class UsageLimitNotice {
  /** Waiting Sessions by provider, oldest first, keyed by interaction id. */
  private readonly waiting = new Map<string, Map<string, WaitingSession>>()
  private readonly providerOf = new Map<string, string>()

  private readonly ledger: DesktopNotificationLedger
  private readonly now: () => number

  constructor(ledger: DesktopNotificationLedger, now: () => number = Date.now) {
    this.ledger = ledger
    this.now = now
  }

  /** Whether this interaction belongs to the notice; it then gets no notification of its own. */
  owns(interaction: AgentLoopInteraction) {
    return usageLimitPauseOf(interaction) !== null
  }

  /** Joins the Session to its provider's notice when the returned effect runs. */
  paused(sessionId: string, interaction: AgentLoopInteraction, occurredAt: number) {
    return Effect.suspend(() => {
      const pause = usageLimitPauseOf(interaction)
      if (pause === null) return Effect.void
      const group = this.waiting.get(pause.provider) ?? new Map<string, WaitingSession>()
      group.set(interaction.interactionId, {
        sessionId,
        interactionId: interaction.interactionId,
        createdAt: interaction.createdAt,
        pause,
      })
      this.waiting.set(pause.provider, group)
      this.providerOf.set(interaction.interactionId, pause.provider)
      return this.show(pause.provider, occurredAt)
    })
  }

  /** The interaction was answered, stopped or timed out; null when it was none of the notice's. */
  resolved(interactionId: string, occurredAt: number) {
    const provider = this.providerOf.get(interactionId)
    if (provider === undefined) return null
    this.providerOf.delete(interactionId)
    const group = this.waiting.get(provider)
    group?.delete(interactionId)
    if (!group || group.size === 0) {
      this.waiting.delete(provider)
      return this.ledger.withdraw(this.target(provider, null))
    }
    return this.show(provider, occurredAt)
  }

  /** A Session archived or deleted while it waited stops counting. */
  forgetSession(sessionId: string, occurredAt: number) {
    const resolutions = [...this.waiting.values()].flatMap((group) =>
      [...group.values()].filter((entry) => entry.sessionId === sessionId),
    )
    return Effect.forEach(
      resolutions,
      (entry) => this.resolved(entry.interactionId, occurredAt) ?? Effect.void,
    ).pipe(Effect.asVoid)
  }

  private target(provider: string, sessionId: string | null) {
    return {
      kind: 'usage-limit',
      provider,
      sessionId: sessionId ?? provider,
    } satisfies DesktopNotificationTarget
  }

  private show(provider: string, occurredAt: number) {
    const group = [...(this.waiting.get(provider)?.values() ?? [])].sort(
      (left, right) => left.createdAt - right.createdAt,
    )
    const first = group[0]
    if (!first) return Effect.void
    const notice = usageLimitNotice({
      limit: first.pause.limit,
      providerName: first.pause.providerName,
      ...(first.pause.resetsAt === undefined ? {} : { resetsAt: first.pause.resetsAt }),
      waitingSessions: new Set(group.map((entry) => entry.sessionId)).size,
      now: this.now(),
    })
    return this.ledger.show({
      target: this.target(provider, first.sessionId),
      candidate: NEEDS_YOU_USAGE_LIMIT,
      // Needs you is never muted, so no Session's mute applies.
      subject: { sessionId: null, projectPath: null },
      title: { title: notice.headline },
      body: notice.waiting,
      preview: first.pause.providerMessage ?? null,
      occurredAt,
    })
  }
}
