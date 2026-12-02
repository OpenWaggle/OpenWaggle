import type { SessionSummary } from '@shared/types/session'
import { useSessionStore } from '@/features/sessions/state'

/**
 * Where a Session stands with respect to a Hive. `unknown` while nothing the renderer holds
 * describes it yet: it is in no catalog and its tree has not landed.
 */
export type SessionHiveMembership = 'in-hive' | 'outside-hive' | 'unknown'

const IN_HIVE: SessionHiveMembership = 'in-hive'
const OUTSIDE_HIVE: SessionHiveMembership = 'outside-hive'
const UNKNOWN: SessionHiveMembership = 'unknown'

/** True for a live Queen or Worker Session; legacy task-runner ancestry is not a Hive. */
function lineageInHive(lineage: SessionSummary['lineage']) {
  return lineage !== undefined && lineage.role !== 'independent' && lineage.historical !== true
}

function catalogEntry(catalogs: readonly (readonly SessionSummary[])[], sessionId: string) {
  for (const catalog of catalogs) {
    const entry = catalog.find((session) => String(session.id) === sessionId)
    if (entry) return entry
  }
  return null
}

/**
 * Whether a Session is in a Hive, from its summary's lineage. The Panel rail and the Hive panel
 * both read it, so the panel never says "Only for Sessions in a Hive" where the rail enabled it
 * (#547). A catalog entry wins; the shown workspace's or the last read tree's summary answers for
 * a Session the catalog does not hold, and only when it is that Session's. With neither, it is
 * unknown until one arrives, or outside a Hive once the Session's workspace read failed, so
 * nothing waits on it forever.
 */
export function sessionHiveMembership(input: {
  readonly sessionId: string | null
  readonly catalogs: readonly (readonly SessionSummary[])[]
  /** The shown workspace's and the last read tree's summaries; only the Session's own answers. */
  readonly treeSessions: readonly (SessionSummary | null | undefined)[]
  readonly readFailed: boolean
}) {
  const { sessionId } = input
  if (sessionId === null) return OUTSIDE_HIVE
  const tree = input.treeSessions.find((session) => session && String(session.id) === sessionId)
  const summary = catalogEntry(input.catalogs, sessionId) ?? tree ?? null
  if (summary === null) return input.readFailed ? OUTSIDE_HIVE : UNKNOWN
  return lineageInHive(summary.lineage) ? IN_HIVE : OUTSIDE_HIVE
}

/**
 * `sessionHiveMembership` for a Session, from the Session store. One selector returns the answer,
 * so a caller renders again only when it changes, not on every catalog or tree update.
 */
export function useSessionHiveMembership(sessionId: string | null) {
  return useSessionStore((state) =>
    sessionHiveMembership({
      sessionId,
      catalogs: [state.sessions, state.archivedSessions, state.hiveSessions],
      // A tree refresh of another Session (a sidebar rename) replaces `activeSessionTree`; the
      // shown workspace still holds the routed Session's own summary.
      treeSessions: [state.activeWorkspace?.tree.session, state.activeSessionTree?.session],
      readFailed: sessionId !== null && String(state.workspaceReadFailure?.sessionId) === sessionId,
    }),
  )
}
