import { SessionId } from '@shared/types/brand'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { useNavigate } from '@tanstack/react-router'
import { useChatStore } from '@/features/chat/state'
import { useChangeRequestLinkedSessions } from '@/queries/change-request-linked-sessions'
import { useWorkOnChangeRequest } from '@/queries/change-request-work-on'

const NO_KEYS: readonly string[] = []

/**
 * The Sessions that link the request, "Work on this", and opening a Session as the Sidebar does.
 * A started Session opens at once; a refusal's sentence goes to `onNotice`.
 */
export function useChangeRequestWorkOn(url: string, onNotice: (message: string | null) => void) {
  const navigate = useNavigate()
  const identity = linkedChangeRequestIdentityFromUrl(url)
  const key = identity === null ? null : linkedChangeRequestKey(identity)
  const linked = useChangeRequestLinkedSessions(key === null ? NO_KEYS : [key])
  const { start, pending } = useWorkOnChangeRequest()
  const open = (sessionId: string) => {
    useChatStore.getState().setActiveSession(SessionId(sessionId))
    void navigate({ to: '/sessions/$sessionId', params: { sessionId } })
  }
  return {
    sessions: key === null ? [] : linked.sessionsOf(key),
    pending,
    open,
    start: async () => {
      if (pending) return
      onNotice(null)
      const result = await start(url)
      if (result.status === 'started') open(String(result.sessionId))
      else onNotice(result.message)
    },
  }
}
