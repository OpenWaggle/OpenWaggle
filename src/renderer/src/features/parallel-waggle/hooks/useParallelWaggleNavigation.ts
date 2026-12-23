import {
  type ParallelWaggleGroupId,
  type ParallelWaggleMemberId,
  SessionId,
} from '@shared/types/brand'
import { useNavigate } from '@tanstack/react-router'
import { useChatStore } from '@/features/chat/state'

/**
 * Where a group's surfaces are: its Overview, and a member, which is an ordinary Session. The
 * Overview opens beside the sidebar (`/parallel-waggle/$groupId`); `keep` opens it with the Keep
 * confirmation for that member showing.
 */
export function useParallelWaggleNavigation() {
  const navigate = useNavigate()
  // Selecting the Session first leaves a new-session draft the way the sidebar and palette do:
  // the route sends a Session URL back to `/` while the store still holds a draft.
  const select = (sessionId: string) =>
    useChatStore.getState().setActiveSession(SessionId(sessionId))
  return {
    openOverview: (groupId: ParallelWaggleGroupId, keepMemberId?: ParallelWaggleMemberId) =>
      navigate({
        to: '/parallel-waggle/$groupId',
        params: { groupId },
        search: keepMemberId === undefined ? {} : { keep: keepMemberId },
      }),
    openSession: (sessionId: string) => {
      select(sessionId)
      return navigate({ to: '/sessions/$sessionId', params: { sessionId } })
    },
    openDiff: (sessionId: string) => {
      select(sessionId)
      return navigate({
        to: '/sessions/$sessionId',
        params: { sessionId },
        search: { panel: 'diff' },
      })
    },
  }
}
