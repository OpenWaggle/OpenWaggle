import type { ParallelWaggleGroupSummary } from '@shared/types/parallel-waggle'
import type { SessionSummary } from '@shared/types/session'

/**
 * Whether a Session's messages offer Ask other models (Parallel Waggle v1.1, decision 6): a root
 * Session, Chats included, that is not a Hive Worker and is in no active group. A Session a group
 * keeps as history (Kept, detached) is offered it too, and the Host refuses it in a sentence that
 * says to fork it. Attempts and Fusions use the Overview's Add model instead.
 */
export function canAskOtherModels(
  session: Pick<SessionSummary, 'id' | 'archived' | 'lineage'> | undefined,
  groups: readonly ParallelWaggleGroupSummary[],
) {
  if (session === undefined || session.archived === true) return false
  if (session.lineage?.role === 'worker') return false
  return !groups.some((group) =>
    group.members.some((member) => String(member.sessionId) === String(session.id)),
  )
}
