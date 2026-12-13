import type { SessionSummary } from '@shared/types/session'
import { useSessionStore } from '@/features/sessions/state'
import { useChatStore } from './chat-store'

/**
 * The selected Session's catalog summary, which names its project, and whether it is a Chat,
 * before its detail loads; null with no Session selected or none in the catalog yet.
 */
export function useSelectedSessionSummary() {
  const activeSessionId = useChatStore((state) => state.activeSessionId)
  return useSessionStore((state) => {
    if (activeSessionId === null) return null
    const isSelected = (session: SessionSummary) => session.id === activeSessionId
    // An archived Session or a Hive Worker opened by route is only in its own catalog list.
    return (
      state.sessions.find(isSelected) ??
      state.archivedSessions.find(isSelected) ??
      state.hiveSessions.find(isSelected) ??
      null
    )
  })
}
