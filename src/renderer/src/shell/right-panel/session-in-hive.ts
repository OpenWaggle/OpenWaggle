import type { SessionSummary } from '@shared/types/session'
import { useSessionStore } from '@/features/sessions/state'

/** True for a live Queen or Worker Session; legacy task-runner ancestry is not a Hive. */
function lineageInHive(lineage: SessionSummary['lineage']) {
  return lineage !== undefined && lineage.role !== 'independent' && lineage.historical !== true
}

/**
 * Whether a Session is in a Hive, from its summary's lineage. The Panel rail and the Hive panel
 * both read it, so the panel never says "Only for Sessions in a Hive" where the rail enabled it
 * (#547). A catalog entry wins; the open tree's summary answers for a Session the catalog does not
 * hold, and only when it is that Session's.
 */
export function sessionInHive(input: {
  readonly sessionId: string | null
  readonly catalogs: readonly (readonly SessionSummary[])[]
  readonly treeSession: SessionSummary | null | undefined
}) {
  const { sessionId } = input
  if (sessionId === null) return false
  const catalog = input.catalogs.flat().find((session) => String(session.id) === sessionId)
  const tree =
    input.treeSession && String(input.treeSession.id) === sessionId ? input.treeSession : null
  return lineageInHive((catalog ?? tree)?.lineage)
}

/** `sessionInHive` for a Session, from the Session store. */
export function useSessionInHive(sessionId: string | null) {
  const sessions = useSessionStore((state) => state.sessions)
  const archivedSessions = useSessionStore((state) => state.archivedSessions)
  const hiveSessions = useSessionStore((state) => state.hiveSessions)
  const treeSession = useSessionStore((state) => state.activeSessionTree?.session)
  return sessionInHive({
    sessionId,
    catalogs: [sessions, archivedSessions, hiveSessions],
    treeSession,
  })
}
