import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { SessionSummary } from '@shared/types/session'

/**
 * Whether a Session's messages offer Ask other models (Parallel Waggle v1.1, decision 6): a root
 * Session, Chats included, that is not a Hive Worker and that no member row holds. The Host
 * refuses a held Session whatever its group's state, so a Session a group keeps as history (Kept,
 * detached, an archived group) is not offered it either: it can still be forked. `held` is the
 * Host's read of every held Session; the active groups answer first for a group just started.
 * Attempts and Fusions use the Overview's Add model instead.
 */
export function canAskOtherModels(
  session: Pick<SessionSummary, 'id' | 'archived' | 'lineage'> | undefined,
  groups: readonly ParallelWaggleGroupSummary[],
  held: readonly string[],
) {
  if (session === undefined || session.archived === true) return false
  if (session.lineage?.role === 'worker') return false
  const id = String(session.id)
  if (held.includes(id)) return false
  return !groups.some((group) => group.members.some((member) => String(member.sessionId) === id))
}
