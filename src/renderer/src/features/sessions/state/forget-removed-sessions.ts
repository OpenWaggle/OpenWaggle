import type { SessionId } from '@shared/types/brand'
import { useSessionStore } from './session-store'

/**
 * Drops the Sessions the Host removed from the catalog's active list and reads them by id, which
 * lists an archived one as archived. A catalog read that began before the removal cannot undo a
 * read by id. The drop comes with it because a newer read by id, such as the one the Host's own
 * event starts, supersedes this one, and the row showed again until that one landed.
 */
export async function forgetRemovedSessions(sessionIds: readonly SessionId[]) {
  const removed = new Set(sessionIds.map(String))
  const read = useSessionStore.getState().refreshCatalogSessions(sessionIds)
  useSessionStore.setState((state) => ({
    sessions: state.sessions.filter((session) => !removed.has(String(session.id))),
  }))
  await read
}
