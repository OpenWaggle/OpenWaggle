import type { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import type { SessionStatus } from '@shared/types/session-status'
import type { HiveSession } from '@/queries/session-hive-contract'
import { hiveMemberNextActor, hiveParentName } from '@/queries/session-hive-next-actor'

/**
 * Why a stuck Worker needs the person: it asked its parent for help, or its last Run failed or was
 * cut off when the app closed. A failure with no recorded cause reads as a failed Run, as the
 * next-actor rule reads it.
 */
export type StuckWorkerCause = 'help-request' | 'run-failed' | 'run-lost'

/** What the Worker's chat shows above its composer while it is stuck (ADR 0059). */
export interface StuckWorkerCard {
  readonly cause: StuckWorkerCause
  readonly parentTitle: string
  readonly parentSessionId: SessionId | null
  /** What the Worker said when it asked for help; null for a failed Run or a blank reason. */
  readonly reason: string | null
}

function causeOf(lineage: NonNullable<HiveSession['lineage']>) {
  if (lineage.attentionCause === 'worker_request') return 'help-request' as const
  if (lineage.attentionCause === 'run_lost') return 'run-lost' as const
  return 'run-failed' as const
}

/**
 * The card for a Worker whose next actor is the person because it is stuck, by the shared
 * next-actor rule (`hiveMemberNextActor`), or null. A parked approval or question is its own card,
 * and a Worker its parent will pick up needs nothing from the person.
 */
export function stuckWorkerCard(
  session: HiveSession | null,
  liveStatus: SessionStatus | undefined,
) {
  const lineage = session?.lineage
  if (session === null || lineage?.role !== 'worker' || lineage.historical === true) return null
  const next = hiveMemberNextActor(session, liveStatus)
  if (next?.nextActor !== 'user' || next.reason !== 'stuck') return null
  const cause = causeOf(lineage)
  const reason = lineage.attentionReason?.trim() ?? ''
  const card: StuckWorkerCard = {
    cause,
    parentTitle: hiveParentName(session),
    parentSessionId: lineage.parentSessionId ?? null,
    reason: cause === 'help-request' && reason !== '' ? reason : null,
  }
  return card
}

/** The card's sentence, in the words the maintainer settled on. */
export function stuckWorkerCardText(card: StuckWorkerCard) {
  const notRunning = `${card.parentTitle} isn't running`
  if (card.cause === 'run-failed') return `Its last run failed. ${notRunning}.`
  if (card.cause === 'run-lost') {
    return `Its last run was cut off when the app closed. ${notRunning}.`
  }
  // The reason is the Worker's own sentence: one that already ends gets no second stop.
  const asked =
    card.reason === null
      ? `Asked ${card.parentTitle} for help.`
      : `Asked ${card.parentTitle} for help: ${card.reason}${/[.!?…]$/u.test(card.reason) ? '' : '.'}`
  return `${asked} ${notRunning}, so no agent will pick this up.`
}

/**
 * Whether the renderer's summary of a Session says it is a live Worker, so its chat reads its Hive
 * facts; legacy task-runner ancestry is no Hive.
 */
export function isLiveWorkerSummary(summary: SessionSummary | null | undefined) {
  const lineage = summary?.lineage
  return lineage?.role === 'worker' && lineage.historical !== true
}
