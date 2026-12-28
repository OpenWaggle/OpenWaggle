import type { SessionId } from '@shared/types/brand'
import type { QueryClient } from '@tanstack/react-query'
import type { useNavigate } from '@tanstack/react-router'
import {
  beginSessionRemoval,
  useSessionStore,
  withoutRemovedSessions,
} from '@/features/sessions/state'
import { refreshArchivedSessions } from '@/queries/archived-sessions'
import { refreshAfterCommittedSessionMutation } from '@/queries/committed-session-refresh'
import { errorMessage } from './sidebar-action-utils'

/** Live reads and moves for leaving a session that was archived or deleted while open. */
export interface SidebarRemovalNavigation {
  /** The live active session. */
  readonly getActiveSessionId: () => SessionId | null
  /** The section that holds a session, in the order the sidebar renders it. */
  readonly getVisibleSessionIds: (sessionId: SessionId) => readonly SessionId[]
  /** Whether a session is still listed: not archived, deleted or being removed. */
  readonly isSessionListed: (sessionId: SessionId) => boolean
  readonly selectSession: (sessionId: SessionId) => void
  /** Leave every session without creating a new draft session. */
  readonly clearActiveSession: () => void
  /**
   * A Sidebar page is open (ADR 0093), read when the removal starts. The chat store still names the
   * Session the reader left for it, but they are not viewing that Session.
   */
  readonly isOnSidebarPage: () => boolean
}

export interface SessionRemovalDeps {
  readonly removalNavigation: SidebarRemovalNavigation
  readonly navigate: ReturnType<typeof useNavigate>
  readonly queryClient: QueryClient
  readonly showToast: (message: string) => void
  readonly clearTransientDraftContext: () => void
  readonly loadChatSessions: () => Promise<void>
  readonly loadSessionTrees: () => Promise<void>
}

/**
 * The row a reader lands on when the one they are viewing leaves the list: the nearest still-listed
 * row after it, else before it. `isListed` leaves out neighbours whose own removal still runs, as
 * the rendered order may be older than their click.
 */
export function adjacentSessionId(
  visibleSessionIds: readonly SessionId[],
  removedSessionId: SessionId,
  isListed: (sessionId: SessionId) => boolean = () => true,
) {
  const index = visibleSessionIds.findIndex((id) => String(id) === String(removedSessionId))
  const candidate = (id: SessionId | undefined) =>
    id !== undefined && String(id) !== String(removedSessionId) && isListed(id)
  if (index === -1) return visibleSessionIds.find(candidate) ?? null
  const after = visibleSessionIds.slice(index + 1).find(candidate)
  if (after) return after
  return [...visibleSessionIds.slice(0, index)].reverse().find(candidate) ?? null
}

/**
 * Archiving or deleting the open session moves the reader to its neighbour in the sidebar at the
 * click, not once the Host is done, which can take many seconds. With no neighbour left, the
 * reader returns to the empty home, without a draft: a new draft looked as if every archive had
 * created a session. A reader on a Sidebar page stays on it, and the Session they left for the
 * page is only forgotten, so nothing reopens it. An open Worker goes with the session it works
 * for, to that session's neighbour. If the Host then refuses, the row comes back and
 * the reader stays where they are.
 */
function leaveRemovedActiveSession(
  deps: SessionRemovalDeps,
  sessionId: SessionId,
  removedIds: readonly SessionId[],
) {
  const navigation = deps.removalNavigation
  const active = navigation.getActiveSessionId()
  if (active === null || !removedIds.includes(active)) return
  if (navigation.isOnSidebarPage()) {
    navigation.clearActiveSession()
    return
  }
  const neighbour = adjacentSessionId(
    navigation.getVisibleSessionIds(sessionId),
    sessionId,
    navigation.isSessionListed,
  )
  if (neighbour) {
    navigation.selectSession(neighbour)
    return
  }
  deps.clearTransientDraftContext()
  navigation.clearActiveSession()
  void deps.navigate({ to: '/' })
}

/**
 * Reads the lists again to show what the Host has: a removal takes the Workers under the Session
 * along, one Host command each, so a failure can come after part of it committed.
 */
async function reloadAfterFailedRemoval(
  deps: SessionRemovalDeps,
  sessionIds: readonly SessionId[],
) {
  try {
    await Promise.all([
      deps.loadChatSessions(),
      deps.loadSessionTrees(),
      refreshArchivedSessions(deps.queryClient),
      useSessionStore.getState().refreshCatalogSessions(sessionIds),
    ])
  } catch (error) {
    deps.showToast(`Failed to refresh sessions: ${errorMessage(error)}`)
  }
}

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

/**
 * The Sessions with the Workers under them that the catalog holds, which a removal takes along.
 * The catalog page lists no Worker, so a reload keeps a pinned one's entry until it is read.
 */
export function withCatalogWorkers(sessionIds: readonly SessionId[]) {
  const catalog = useSessionStore.getState().sessions
  const removing = new Map(sessionIds.map((id) => [String(id), 1]))
  const kept = new Set(withoutRemovedSessions(catalog, removing))
  return [
    ...sessionIds,
    ...catalog
      .filter((session) => !kept.has(session) && !removing.has(String(session.id)))
      .map((session) => session.id),
  ]
}

interface SessionRemoval<A> {
  readonly verb: 'archive' | 'delete'
  readonly sessionId: SessionId
  readonly remove: () => Promise<A>
  /** Clears what this window holds of the Session, once the Host removed it. */
  readonly cleanUp: (removed: A) => Promise<void>
  /** Reads the lists the removal changed. */
  readonly refresh: () => Promise<unknown>
}

/**
 * Takes the row away and leaves the Session at the click, then asks the Host. The Session stays
 * hidden until the lists were read again after the Host answered, so its row neither flickers back
 * after a removal nor stays away after a refusal, which a toast explains. Its drafts and panels
 * go only once the Host removed it.
 */
export async function removeSession<A>(deps: SessionRemovalDeps, removal: SessionRemoval<A>) {
  const { sessionId } = removal
  const removedIds = withCatalogWorkers([sessionId])
  const endRemoval = beginSessionRemoval(removedIds, removal.verb)
  const fail = (error: unknown) => {
    deps.showToast(`Failed to ${removal.verb} session: ${errorMessage(error)}`)
  }
  try {
    leaveRemovedActiveSession(deps, sessionId, removedIds)
    const outcome = await removal.remove().then(
      (removed) => ({ removed }),
      (error: unknown) => {
        fail(error)
        return null
      },
    )
    if (outcome === null) {
      await reloadAfterFailedRemoval(deps, removedIds)
      return
    }
    await refreshAfterCommittedSessionMutation(
      () => removal.cleanUp(outcome.removed),
      () => Promise.all([removal.refresh(), forgetRemovedSessions(removedIds)]),
    )
    // A reader who reopened it meanwhile, as with Back, leaves it too now that it is gone.
    leaveRemovedActiveSession(deps, sessionId, removedIds)
  } catch (error) {
    fail(error)
  } finally {
    endRemoval()
  }
}
