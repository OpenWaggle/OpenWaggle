import type { SessionId } from '@shared/types/brand'
import { useSessionStore } from '@/features/sessions/state'
import { removeSummary } from './chat-store-helpers'
import { markSessionMutation } from './chat-store-session-reads'
import type { ChatState } from './chat-store-types'

type ChatSet = (partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)) => void

/** Forgets a Session the Host no longer has, leaving it when it is the open one. */
export function removeMissingSession(id: SessionId, set: ChatSet) {
  markSessionMutation(id)
  set((state) => {
    const sessionById = new Map(state.sessionById)
    const missingSessionIds = new Set(state.missingSessionIds)
    sessionById.delete(id)
    missingSessionIds.add(id)
    return {
      sessionById,
      missingSessionIds,
      sessions: removeSummary(state.sessions, id),
      ...(state.activeSessionId === id
        ? { activeSessionId: null, activeSession: null, draftSession: null }
        : {}),
    }
  })
}

/**
 * Reloads the catalog without the gone Session. When it was the open one, the chat route sees it
 * missing and leaves for a new chat, which clears the view (`showSessionWorkspace(null)`).
 */
export function reloadCatalogWithoutMissingSession() {
  void useSessionStore.getState().loadSessions()
}
