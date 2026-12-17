import type { SessionId } from '@shared/types/brand'
import { isNoteApprovalRequest } from '../lib/agent-authorization-ribbon-model'
import { useAgentLoopEventStore } from '../state/agent-loop-event-store'

/**
 * Whether the Session has a note approval of this kind waiting on the user (#622 decision 15), so
 * a `save_note` row still running can say it waits for them. An approval names no tool call, but
 * whether a change asks is decided per Run (outside content, or "Ask me before saving"), so every
 * save running beside a waiting save is waiting too, if only behind it in the ribbon's queue.
 */
export function useNoteApprovalWaiting(sessionId: SessionId | null, change: 'save' | 'remove') {
  return useAgentLoopEventStore((state) => {
    if (sessionId === null) return false
    const interactions = state.sessionsById.get(sessionId)?.interactions ?? []
    return interactions.some(
      (interaction) => isNoteApprovalRequest(interaction) && interaction.note.change === change,
    )
  })
}
