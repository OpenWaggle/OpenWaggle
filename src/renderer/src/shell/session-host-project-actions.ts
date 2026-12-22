import type { QueryClient } from '@tanstack/react-query'
import { isProjectActionQueryAffected } from '@/features/project-actions'
import { useSessionStore } from '@/features/sessions/state'

/** The projects of the changed Sessions the window holds, and the changed Sessions it does not. */
function changedSessionProjects(changed: ReadonlySet<string>) {
  const projectPaths = new Set<string>()
  const known = new Set<string>()
  const { sessions, archivedSessions, hiveSessions } = useSessionStore.getState()
  for (const session of [...sessions, ...archivedSessions, ...hiveSessions]) {
    const sessionId = String(session.id)
    if (!changed.has(sessionId)) continue
    known.add(sessionId)
    if (session.projectPath) projectPaths.add(session.projectPath)
  }
  return { projectPaths, unknown: [...changed].filter((sessionId) => !known.has(sessionId)) }
}

/**
 * Project Actions are no longer polled (B7/D9): a Session's Run starting or settling is when its
 * agent may have started an action, changed the catalog, or birthed a worktree. Only the changed
 * Sessions' queries and their projects' are read again, never discovery: invalidating every
 * project's queries on each Worker's state change read more than the polls it replaced. A deleted
 * Session's own queries are not read again: the view is about to leave it.
 *
 * The catalog page lists no Worker (ADR 0051, amended 2026-12-22), so a changed Worker is often
 * not held yet. Its project is read once the batch's catalog read (`catalogRead`) has brought its
 * entry in; only a Session still unknown then, a deleted one, falls back to every project.
 */
export function invalidateChangedProjectActions(
  queryClient: QueryClient,
  sessionIds: readonly string[],
  deletedSessionIds: ReadonlySet<string>,
  catalogRead: Promise<unknown> | undefined,
) {
  const changed = new Set(sessionIds)
  const invalidate = (projectPaths: ReadonlySet<string>, unknownProject: boolean) => {
    const change = { sessionIds: changed, projectPaths, unknownProject, deletedSessionIds }
    void queryClient.invalidateQueries({
      predicate: (query) => isProjectActionQueryAffected(query.queryKey, change),
    })
  }
  const held = changedSessionProjects(changed)
  if (held.unknown.length === 0 || catalogRead === undefined) {
    invalidate(held.projectPaths, held.unknown.length > 0)
    return
  }
  void catalogRead
    .catch(() => undefined)
    .then(() => {
      const read = changedSessionProjects(changed)
      invalidate(read.projectPaths, read.unknown.length > 0)
    })
}
