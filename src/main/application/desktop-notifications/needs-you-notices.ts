import { matchBy } from '@openwaggle/ts-match'
import { hivePendingRequestOf } from '@shared/domain/hive-next-actor'
import type {
  AgentLoopInteraction,
  AgentLoopUsageLimitPause,
} from '@shared/types/agent-loop-interaction'
import type { DesktopNotificationTarget } from '@shared/types/desktop-notification'
import type { HivePendingRequest } from '@shared/types/hive-next-actor'
import { usageLimitNotice } from '@shared/utils/desktop-notification-copy'
import * as Effect from 'effect/Effect'
import type { DesktopNotificationFactsShape } from '../../ports/desktop-notification-facts'
import {
  type DesktopNotificationLedger,
  sessionNotificationTarget,
} from './desktop-notification-ledger'
import {
  reconcileNeedsYouNotices,
  sortedWaitingGroup,
  type WaitingUsageLimitSession,
} from './needs-you-reconcile'

const NEEDS_YOU_USAGE_LIMIT = { category: 'needs-you', reason: 'usage-limit' } as const

/** The preview line of a Needs you notification: what the parked request asks. */
function interactionPreview(interaction: AgentLoopInteraction) {
  return matchBy(interaction, 'kind')
    .with('confirm', (confirm) => [confirm.title, confirm.message].filter(Boolean).join(': '))
    .with('select', 'input', 'editor', (prompt) => prompt.title)
    .with('custom', (custom) => custom.customType)
    .with('notify', (notify) => notify.message)
    .exhaustive()
}

function needsYouReason(request: HivePendingRequest) {
  return request === 'approval' ? ('awaiting-approval' as const) : ('awaiting-answer' as const)
}

/** A usage-limit pause, the request a Run parks when a provider's limit stopped it (ADR 0092). */
function usageLimitPauseOf(interaction: AgentLoopInteraction) {
  return interaction.kind === 'confirm' ? (interaction.usageLimit ?? null) : null
}

export interface NeedsYouNoticesDependencies {
  readonly ledger: DesktopNotificationLedger
  readonly facts: DesktopNotificationFactsShape
  /** The strongest request a Run has parked for the person on the Session, if any. */
  readonly pendingRequest: (sessionId: string) => HivePendingRequest | null
  /** Whether "Resume runs when a usage limit resets" is on (#735); off when not given. */
  readonly resumesAtUsageLimitReset?: () => Effect.Effect<boolean>
}

/** Resume times this close read as one time in the notice, which shows minutes. */
const SAME_RESUME_TIME_MS = 60_000

/**
 * When every waiting Run of a group resumes by itself at the same time, that time; undefined when
 * the switch is off, one of them waits for the person, or their times differ, since one time would
 * then be wrong for some of them (#735).
 */
function groupResumesAt(group: readonly WaitingUsageLimitSession[], now: number) {
  const times = group.map((entry) => entry.pause.resumesAt)
  if (times.some((at) => at === undefined || at <= now)) return undefined
  const known = times.filter((at) => at !== undefined)
  const first = Math.min(...known)
  return Math.max(...known) - first < SAME_RESUME_TIME_MS ? first : undefined
}

/**
 * Needs you for a request a Run parked for the person (ADR 0062): one notification per Session,
 * for every Session, Workers included, whoever started the Run, withdrawn once nothing waits there.
 *
 * A usage-limit pause is the exception (ADR 0092): every Run the same provider's limit pauses joins
 * one notification, "OpenAI limit reached, resets 14:32" with "3 Sessions waiting", which counts
 * each Session as it joins and is withdrawn once none waits. A click opens the Session that waited
 * first, where the docked card lists the others.
 */
export class NeedsYouNotices {
  /** Waiting Sessions by provider, oldest first, keyed by interaction id. */
  private readonly waiting = new Map<string, Map<string, WaitingUsageLimitSession>>()
  private readonly providerOf = new Map<string, string>()

  private readonly dependencies: NeedsYouNoticesDependencies
  private readonly now: () => number

  constructor(dependencies: NeedsYouNoticesDependencies, now: () => number = Date.now) {
    this.dependencies = dependencies
    this.now = now
  }

  requested(sessionId: string, interaction: AgentLoopInteraction, occurredAt: number) {
    const request = hivePendingRequestOf(interaction)
    if (request === null) return Effect.void
    const pause = usageLimitPauseOf(interaction)
    return this.dependencies.facts.session(sessionId).pipe(
      Effect.flatMap((session) => {
        if (!session || session.archived) return Effect.void
        if (pause !== null) return this.paused(sessionId, interaction, pause, occurredAt)
        const target = sessionNotificationTarget(sessionId)
        const reason = needsYouReason(request)
        const standing = this.dependencies.ledger.get(target)
        if (standing?.category === 'needs-you' && standing.reason === reason) return Effect.void
        return this.dependencies.ledger.show({
          target,
          candidate: { category: 'needs-you', reason },
          subject: { sessionId, projectPath: session.projectPath },
          title: session,
          preview: interactionPreview(interaction),
          occurredAt,
        })
      }),
    )
  }

  /** A request was answered, stopped or timed out. */
  resolved(sessionId: string, interactionId: string, occurredAt: number) {
    const grouped = this.pauseResolved(interactionId, occurredAt)
    if (grouped !== null) return grouped
    const target = sessionNotificationTarget(sessionId)
    const standing = this.dependencies.ledger.get(target)
    if (standing?.category !== 'needs-you' || standing.reason === 'stuck') return Effect.void
    if (this.dependencies.pendingRequest(sessionId) !== null) return Effect.void
    return this.dependencies.ledger.withdraw(target)
  }

  private paused(
    sessionId: string,
    interaction: AgentLoopInteraction,
    pause: AgentLoopUsageLimitPause,
    occurredAt: number,
  ) {
    const existingGroup = this.waiting.get(pause.provider)
    if (
      existingGroup?.has(interaction.interactionId) &&
      this.dependencies.ledger.get(this.target(pause.provider, null)) !== null
    ) {
      return Effect.void
    }
    const group = existingGroup ?? new Map<string, WaitingUsageLimitSession>()
    group.set(interaction.interactionId, {
      sessionId,
      interactionId: interaction.interactionId,
      createdAt: interaction.createdAt,
      pause,
    })
    this.waiting.set(pause.provider, group)
    this.providerOf.set(interaction.interactionId, pause.provider)
    return this.show(pause.provider, occurredAt)
  }

  /** A usage-limit pause was answered; null when the interaction was none. */
  private pauseResolved(interactionId: string, occurredAt: number) {
    const provider = this.providerOf.get(interactionId)
    if (provider === undefined) return null
    this.providerOf.delete(interactionId)
    const group = this.waiting.get(provider)
    group?.delete(interactionId)
    if (!group || group.size === 0) {
      this.waiting.delete(provider)
      return this.dependencies.ledger.withdraw(this.target(provider, null))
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
      (entry) => this.pauseResolved(entry.interactionId, occurredAt) ?? Effect.void,
    ).pipe(Effect.asVoid)
  }

  /** Reconciles standing Needs you notices against canonical pending interactions. */
  reconcile(interactions: readonly AgentLoopInteraction[], occurredAt: number) {
    return reconcileNeedsYouNotices(
      {
        facts: this.dependencies.facts,
        ledger: this.dependencies.ledger,
        waiting: this.waiting,
        providerOf: this.providerOf,
        interactionPreview,
        needsYouReason,
        usageLimitPauseOf,
        usageLimitTarget: (provider, sessionId) => this.target(provider, sessionId),
        showUsageLimit: (provider, at) => this.show(provider, at),
      },
      interactions,
      occurredAt,
    )
  }

  private target(provider: string, sessionId: string | null) {
    return {
      kind: 'usage-limit',
      provider,
      sessionId: sessionId ?? provider,
    } satisfies DesktopNotificationTarget
  }

  private show(provider: string, occurredAt: number) {
    const rawGroup = this.waiting.get(provider)
    const group = rawGroup ? sortedWaitingGroup(rawGroup) : []
    const first = group[0]
    if (!first) return Effect.void
    const readSwitch = this.dependencies.resumesAtUsageLimitReset ?? (() => Effect.succeed(false))
    return readSwitch().pipe(
      Effect.flatMap((resumeOn) => {
        const now = this.now()
        const resumesAt = resumeOn ? groupResumesAt(group, now) : undefined
        const notice = usageLimitNotice({
          limit: first.pause.limit,
          providerName: first.pause.providerName,
          ...(first.pause.resetsAt === undefined ? {} : { resetsAt: first.pause.resetsAt }),
          ...(resumesAt === undefined ? {} : { resumesAt }),
          waitingSessions: new Set(group.map((entry) => entry.sessionId)).size,
          now,
        })
        return this.showNotice(provider, first.sessionId, notice, first.pause, occurredAt)
      }),
    )
  }

  private showNotice(
    provider: string,
    firstSessionId: string,
    notice: ReturnType<typeof usageLimitNotice>,
    pause: AgentLoopUsageLimitPause,
    occurredAt: number,
  ) {
    return this.dependencies.ledger.show({
      target: this.target(provider, firstSessionId),
      candidate: NEEDS_YOU_USAGE_LIMIT,
      // Needs you is never muted, so no Session's mute applies.
      subject: { sessionId: null, projectPath: null },
      title: { title: notice.headline },
      body: notice.waiting,
      preview: pause.providerMessage ?? null,
      occurredAt,
    })
  }
}
