import { useRouterState } from '@tanstack/react-router'
import { sessionIdOfPath } from '@/shared/lib/session-route-path'
import { useParallelWaggleGroups } from '../hooks/useParallelWaggleGroups'
import { groupOfSession } from '../lib/parallel-waggle-groups'
import { ParallelWaggleMemberStrip } from './ParallelWaggleMemberStrip'

/** The member strip for the Session the route shows, when it belongs to a group; else nothing. */
export function ActiveParallelWaggleStrip() {
  const sessionId = useRouterState({
    select: (state) => sessionIdOfPath(state.location.pathname),
  })
  const { groups } = useParallelWaggleGroups()
  const group = groupOfSession(groups, sessionId)
  if (group === undefined || sessionId === null) return null
  return <ParallelWaggleMemberStrip group={group} sessionId={sessionId} />
}
