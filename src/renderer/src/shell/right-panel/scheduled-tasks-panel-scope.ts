import { isChatSession } from '@shared/domain/chat-session'
import { composerProjectPath, useChatStore } from '@/features/chat/state'
import { useSessionProjectPath } from '@/features/sessions/hooks'

/**
 * The Session and project the Scheduled surface shows, for its body and its header alike. A Chat
 * has no project; its surface shows the Chat's own tasks (ADR 0075). Neither has a New chat draft,
 * while the saved project still names the one the person left (`composerProjectPath`).
 */
export function useScheduledTasksPanelScope() {
  const activeSessionId = useChatStore((state) => state.activeSessionId)
  const chat = useChatStore(
    (state) => state.activeSession !== null && isChatSession(state.activeSession),
  )
  const sessionProjectPath = useSessionProjectPath()
  return {
    sessionId: activeSessionId === null ? null : String(activeSessionId),
    projectPath: useChatStore((state) => composerProjectPath(state, sessionProjectPath)),
    chat,
  }
}
