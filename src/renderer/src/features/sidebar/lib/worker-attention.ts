import type { SessionSummary } from '@shared/types/session'

/** What a Queen's sidebar line reports about her hidden Workers (ADR 0059). */
export interface QueenWorkerAttention {
  /** Workers only the person can unblock: "n need you", in the attention colour. */
  readonly needYou: number
  /** Her direct Workers waiting for her: a muted "n waiting for ‹Queen›", no dot. */
  readonly waiting: number
}

export const NO_QUEEN_WORKER_ATTENTION: QueenWorkerAttention = { needYou: 0, waiting: 0 }

/**
 * Per-Queen counts of hidden Workers by who acts next, keyed by Hive root (ADR 0051, ADR 0059).
 * The Host decides which Workers each Queen's line reports, by the Hive panel's rule, and sends
 * them on her summary (`lineage.workerAttention`), so the sidebar loads no Worker to count them
 * (ADR 0051, amended 2026-12-22). A pinned Worker is not hidden: its own Pinned row shows it.
 */
export function workerAttentionByQueen(
  sessions: readonly SessionSummary[],
  pinnedSessionIds: ReadonlySet<string>,
) {
  const hidden = (ids: readonly unknown[]) =>
    ids.filter((id) => !pinnedSessionIds.has(String(id))).length
  const byQueen = new Map<string, QueenWorkerAttention>()
  for (const session of sessions) {
    const attention = session.archived === true ? undefined : session.lineage?.workerAttention
    if (attention === undefined) continue
    const counts = {
      needYou: hidden(attention.needYouSessionIds),
      waiting: hidden(attention.waitingSessionIds),
    }
    if (counts.needYou > 0 || counts.waiting > 0) byQueen.set(String(session.id), counts)
  }
  return byQueen
}

export function queenWorkerAttention(
  byQueen: ReadonlyMap<string, QueenWorkerAttention>,
  queenId: string,
) {
  return byQueen.get(queenId) ?? NO_QUEEN_WORKER_ATTENTION
}

/**
 * The Queen whose sidebar row keeps the Hive-home highlight while this Session is open
 * (ADR 0051), or null. Only a Spawn-lineage Worker has one; a legacy task-runner Worker is not
 * in the Hive panel, so its parent is no Hive home.
 */
export function hiveHomeQueenId(session: SessionSummary | undefined) {
  const lineage = session?.lineage
  if (lineage?.role !== 'worker' || lineage.historical === true) return null
  const queenId = lineage.hiveRootSessionId ?? lineage.parentSessionId
  return queenId === undefined ? null : String(queenId)
}
