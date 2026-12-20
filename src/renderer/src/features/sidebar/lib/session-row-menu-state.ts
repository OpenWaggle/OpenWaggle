import { isChatSession } from '@shared/domain/chat-session'
import type { SessionSummary } from '@shared/types/session'
import { directWorkerCount } from './session-lineage'

/**
 * What a Session's row menu needs to know about the Session, the same for a row in the sections
 * and a row of the search list, so an item cannot reach only one of them.
 */
export function sessionRowMenuState(session: SessionSummary, isPinned: boolean) {
  const chat = isChatSession(session)
  return {
    isPinned,
    directWorkerCount: directWorkerCount(session),
    chat,
    title: session.title,
    // A Chat's Worker shares its folder and stays there; only the Chat itself moves (ADR 0076).
    ...(chat && session.lineage?.role !== 'worker'
      ? { movableChat: { title: session.title } }
      : {}),
  }
}
