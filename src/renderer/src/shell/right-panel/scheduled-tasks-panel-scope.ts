import { isChatSession } from '@shared/domain/chat-session'
import { useChatStore } from '@/features/chat/state'
import { useSessionProjectPath } from '@/features/sessions/hooks'

/**
 * The Session and project the Scheduled surface shows, for its body and its header alike. A Chat
 * has no project; its surface shows the Chat's own tasks (ADR 0075).
 */
export function useScheduledTasksPanelScope() {
  const activeSessionId = useChatStore((state) => state.activeSessionId)
  const chat = useChatStore(
    (state) => state.activeSession !== null && isChatSession(state.activeSession),
  )
  return {
    sessionId: activeSessionId === null ? null : String(activeSessionId),
    projectPath: useSessionProjectPath(),
    chat,
  }
}
