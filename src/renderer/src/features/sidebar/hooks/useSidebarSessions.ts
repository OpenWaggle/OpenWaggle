import { useSessions } from '@/features/sessions/hooks'
import { useSessionRemovalStore, withoutRemovedSessions } from '@/features/sessions/state'

/** The Session catalog without the Sessions being archived or deleted: they leave at the click. */
export function useSidebarSessions() {
  const catalog = useSessions()
  const removals = useSessionRemovalStore((state) => state.removals)
  return { ...catalog, sessions: withoutRemovedSessions(catalog.sessions, removals) }
}
