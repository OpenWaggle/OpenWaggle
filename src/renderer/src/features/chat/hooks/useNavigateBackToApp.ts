import { useNavigate } from '@tanstack/react-router'
import { useChat } from './useChat'

/**
 * "Back to app" for Settings, the full-page route that hides the sidebar and header: return to
 * the active session, or to the start view when none is open. A Sidebar page keeps the sidebar, so
 * it has no such button.
 */
export function useNavigateBackToApp() {
  const navigate = useNavigate()
  const { activeSessionId } = useChat()

  return () => {
    if (activeSessionId) {
      void navigate({
        to: '/sessions/$sessionId',
        params: { sessionId: String(activeSessionId) },
      })
      return
    }
    void navigate({ to: '/' })
  }
}
