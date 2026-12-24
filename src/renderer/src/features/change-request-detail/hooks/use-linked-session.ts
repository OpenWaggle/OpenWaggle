import { SessionId } from '@shared/types/brand'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useChatStore } from '@/features/chat/state'
import { useChangeRequestLinkedSessions } from '@/queries/change-request-linked-sessions'
import { sessionLinkedChangeRequestsQueryOptions } from '@/queries/linked-change-requests'

const NO_KEYS: readonly string[] = []

/**
 * The Sessions that link the request, newest link first, and the one the detail offers: the
 * newest not archived. `onBranch` says that Session linked it from its own branch, so its Changes
 * panel reads the request's code. `open` opens a Session as the Sidebar does, on its Changes
 * panel when asked.
 */
export function useLinkedSession(url: string) {
  const navigate = useNavigate()
  const identity = linkedChangeRequestIdentityFromUrl(url)
  const key = identity === null ? null : linkedChangeRequestKey(identity)
  const linked = useChangeRequestLinkedSessions(key === null ? NO_KEYS : [key])
  const sessions = key === null ? [] : linked.sessionsOf(key)
  const session = sessions.find((candidate) => !candidate.archived) ?? null
  const links = useQuery(
    sessionLinkedChangeRequestsQueryOptions(session === null ? null : session.sessionId),
  ).data
  const onBranch = links?.some((link) => link.key === key && link.source === 'branch') === true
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
