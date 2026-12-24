import { SessionId } from '@shared/types/brand'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { useNavigate } from '@tanstack/react-router'
import { useChatStore } from '@/features/chat/state'
import { useChangeRequestLinkedSessions } from '@/queries/change-request-linked-sessions'

const NO_KEYS: readonly string[] = []

/**
 * The Sessions that link the request, newest link first, and the one the detail offers: the
 * newest not archived. `onBranch` says that Session's folder is on the request's head branch, so
 * its Changes panel reads the request's code. `open` opens a Session as the Sidebar does, on its Changes
 * panel when asked.
 */
export function useLinkedSession(url: string) {
  const navigate = useNavigate()
  const identity = linkedChangeRequestIdentityFromUrl(url)
  const key = identity === null ? null : linkedChangeRequestKey(identity)
  const linked = useChangeRequestLinkedSessions(key === null ? NO_KEYS : [key])
  const sessions = key === null ? [] : linked.sessionsOf(key)
  const session = sessions.find((candidate) => !candidate.archived) ?? null
  const onBranch = session?.onRequestBranch === true
  const open = (sessionId: string, panel?: 'diff') => {
    useChatStore.getState().setActiveSession(SessionId(sessionId))
    void navigate({
      to: '/sessions/$sessionId',
      params: { sessionId },
      search: panel === undefined ? {} : { panel },
    })
  }
  return { sessions, session, onBranch, open }
}
