import { isChatSession } from '@shared/domain/chat-session'
import { useChatStore } from '@/features/chat/state'

/** The open Session's id when it is a Chat, which has no project (ADR 0076); null otherwise. */
export function useOpenChatSessionId() {
  return useChatStore((state) =>
    state.activeSession !== null && isChatSession(state.activeSession)
      ? String(state.activeSession.id)
      : null,
  )
}
