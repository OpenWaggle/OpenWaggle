import { SessionId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import {
  isSessionlessHostEvent,
  type SessionHostEventCursor as HostCursor,
} from '@shared/types/session-host-event'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import {
  invalidateDefaultThinkingLevel,
  sessionFollowUpQueueOptions,
  type useChat,
} from '@/features/chat/hooks'
import { useBackgroundRunStore } from '@/features/chat/state'
import type { useSessions } from '@/features/sessions/hooks'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { queryKeys } from '@/queries/query-keys'
import { api } from '@/shared/lib/ipc'
import { invalidateChangedProjectActions } from './session-host-project-actions'
import { invalidateSessionHostResyncQueries } from './session-host-resync-queries'

type ChatLifecycle = Pick<
  ReturnType<typeof useChat>,
  'activeSessionId' | 'loadSessions' | 'refreshSession' | 'updateSessionTitle'
>
type SessionTreeLifecycle = Pick<
  ReturnType<typeof useSessions>,
  'loadSessions' | 'refreshCatalogSessions' | 'refreshSessionTree'
>

interface PendingSessionHostRefresh {
  readonly sessionIds: Set<string>
  /** Sessions whose catalog entry alone changed (a pin, a read receipt): only that is re-read. */
  readonly catalogEntrySessionIds: Set<string>
  readonly queueSessionIds: Set<string>
  readonly deletedSessionIds: Set<string>
  catalog: boolean
  archivedBranches: boolean
  relationshipMayHaveChanged: boolean
  scheduled: boolean
}

/** No route renders an archived or deleted Session: forget its status and cached transcript. */
function forgetRemovedSession(sessionId: SessionId) {
  useSessionStatusStore.getState().clearStatus(sessionId)
  useBackgroundRunStore.getState().clearRunRenderSnapshot(sessionId)
}

function acceptsHostEvent(cursor: HostCursor, previous: HostCursor | null) {
  return !previous ||
    cursor.hostInstanceId !== previous.hostInstanceId ||
    cursor.sequence > previous.sequence
    ? cursor
    : null
}

/**
 * Whether a Worker in `needs_attention` is stuck depends on its parent's Run and queue, read when
 * the Worker's summary is (ADR 0059). So when a parent's state changes, its loaded Workers in that
 * state are read again too. Those are only Workers the window read by id, pinned or opened: the
 * catalog page lists none, and the Host names the Workers a Queen's line reports (ADR 0051,
 * amended 2026-12-22).
 */
export function withStuckCandidateWorkers(
  sessionIds: ReadonlySet<string>,
  sessions: readonly SessionSummary[],
) {
  const workers = sessions
    .filter(
      (session) =>
        session.lineage?.delegationState === 'needs_attention' &&
        session.lineage.parentSessionId !== undefined &&
        sessionIds.has(String(session.lineage.parentSessionId)),
    )
    .map((session) => String(session.id))
  return [...new Set([...sessionIds, ...workers])]
}

function clearPendingSessionHostRefresh(pending: PendingSessionHostRefresh) {
  pending.catalog = false
  pending.archivedBranches = false
  pending.relationshipMayHaveChanged = false
  pending.scheduled = false
  pending.sessionIds.clear()
  pending.catalogEntrySessionIds.clear()
  pending.queueSessionIds.clear()
  pending.deletedSessionIds.clear()
}

function takePendingSessionHostRefresh(
  pending: PendingSessionHostRefresh,
  activeSessionId: ChatLifecycle['activeSessionId'],
) {
  const refreshActiveSession = activeSessionId ? pending.sessionIds.has(activeSessionId) : false
  const refresh = {
    catalog: pending.catalog,
    archivedBranches: pending.archivedBranches,
    catalogSessionIds: withStuckCandidateWorkers(
      pending.sessionIds,
      useSessionStore.getState().sessions,
    ).map(SessionId),
    catalogEntrySessionIds: [...pending.catalogEntrySessionIds]
      .filter((sessionId) => !pending.sessionIds.has(sessionId))
      .map(SessionId),
    queueSessionIds: [...pending.queueSessionIds],
    deletedSessionIds: new Set(pending.deletedSessionIds),
    refreshActiveSession,
    refreshActiveTree: Boolean(
      activeSessionId && (refreshActiveSession || pending.relationshipMayHaveChanged),
    ),
  }
  clearPendingSessionHostRefresh(pending)
  return refresh
}

type SessionHostRefresh = ReturnType<typeof takePendingSessionHostRefresh>

function invalidateSessionHostQueries(
  queryClient: QueryClient,
  refresh: SessionHostRefresh,
  catalogRead: Promise<unknown> | undefined,
) {
  for (const sessionId of refresh.queueSessionIds) {
    void queryClient.invalidateQueries(sessionFollowUpQueueOptions(SessionId(sessionId)))
  }
  if (refresh.catalog) {
    invalidateChangedProjectActions(
      queryClient,
      refresh.queueSessionIds,
      refresh.deletedSessionIds,
      catalogRead,
    )
  }
  if (refresh.archivedBranches) {
    // Archiving, restoring, and deleting anywhere (another window, the CLI, Hive cleanup)
    // changes what the Archived items page lists.
    void queryClient.invalidateQueries({ queryKey: queryKeys.archivedItems })
  }
}

function useSessionTitleUpdates(updateSessionTitle: ChatLifecycle['updateSessionTitle']) {
  useEffect(
    () =>
      api.onSessionTitleUpdated(({ sessionId, title }) => {
        updateSessionTitle(sessionId, title)
      }),
    [updateSessionTitle],
  )
}

/** The catalog entries to read again: every changed Session's, or only those of entry changes. */
function catalogRefreshSessionIds(refresh: SessionHostRefresh) {
  if (refresh.catalog) return [...refresh.catalogSessionIds, ...refresh.catalogEntrySessionIds]
  return refresh.catalogEntrySessionIds
}

function applySessionHostRefresh(
  refresh: SessionHostRefresh,
  input: {
    readonly activeSessionId: ChatLifecycle['activeSessionId']
    readonly refreshCatalogSessions: SessionTreeLifecycle['refreshCatalogSessions']
    readonly refreshSession: ChatLifecycle['refreshSession']
    readonly refreshSessionTree: SessionTreeLifecycle['refreshSessionTree']
  },
) {
  const catalogSessionIds = catalogRefreshSessionIds(refresh)
  const catalogRead =
    refresh.catalog || catalogSessionIds.length > 0
      ? input.refreshCatalogSessions(catalogSessionIds)
      : undefined
  const { activeSessionId } = input
  if (activeSessionId) {
    if (refresh.refreshActiveSession) void input.refreshSession(activeSessionId)
    if (refresh.refreshActiveTree) void input.refreshSessionTree(SessionId(String(activeSessionId)))
  }
  return catalogRead
}

export function useSessionHostRefresh(input: {
  readonly activeSessionId: ChatLifecycle['activeSessionId']
  readonly loadChatSessions: ChatLifecycle['loadSessions']
  readonly loadSessionTrees: SessionTreeLifecycle['loadSessions']
  readonly refreshCatalogSessions: SessionTreeLifecycle['refreshCatalogSessions']
  readonly refreshSession: ChatLifecycle['refreshSession']
  readonly refreshSessionTree: SessionTreeLifecycle['refreshSessionTree']
  readonly updateSessionTitle: ChatLifecycle['updateSessionTitle']
}) {
  const {
    activeSessionId,
    loadChatSessions,
    loadSessionTrees,
    refreshCatalogSessions,
    refreshSession,
    refreshSessionTree,
    updateSessionTitle,
  } = input
  const queryClient = useQueryClient()
  const latestHostCursor = useRef<HostCursor | null>(null)
  const pendingRefresh = useRef<PendingSessionHostRefresh>({
    sessionIds: new Set(),
    catalogEntrySessionIds: new Set(),
    queueSessionIds: new Set(),
    deletedSessionIds: new Set(),
    catalog: false,
    archivedBranches: false,
    relationshipMayHaveChanged: false,
    scheduled: false,
  })
  useSessionTitleUpdates(updateSessionTitle)
  useEffect(() => {
    let active = true
    const flush = () => {
      if (!active) return
      const refresh = takePendingSessionHostRefresh(pendingRefresh.current, activeSessionId)
      const catalogRead = applySessionHostRefresh(refresh, {
        activeSessionId,
        refreshCatalogSessions,
        refreshSession,
        refreshSessionTree,
      })
      invalidateSessionHostQueries(queryClient, refresh, catalogRead)
    }
    const schedule = () => {
      if (pendingRefresh.current.scheduled) return
      pendingRefresh.current.scheduled = true
      queueMicrotask(flush)
    }
    const unsubscribe = api.onSessionHostEvent((event) => {
      const accepted = acceptsHostEvent(event.cursor, latestHostCursor.current)
      if (!accepted) return
      latestHostCursor.current = accepted
      if (event.payload.kind === 'default-thinking-level-changed') {
        void invalidateDefaultThinkingLevel(queryClient)
        return
      }
      if (isSessionlessHostEvent(event.payload)) return
      const { sessionId } = event.payload
      if (event.payload.kind === 'session-list-changed' && event.payload.catalogOnly === true) {
        pendingRefresh.current.catalogEntrySessionIds.add(sessionId)
        schedule()
        return
      }
      if (
        event.payload.kind === 'session-list-changed' &&
        (event.payload.change === 'archived' || event.payload.change === 'deleted')
      ) {
        forgetRemovedSession(SessionId(sessionId))
      }
      if (event.payload.kind === 'session-list-changed' && event.payload.change === 'deleted') {
        pendingRefresh.current.relationshipMayHaveChanged = true
        pendingRefresh.current.deletedSessionIds.add(sessionId)
      }
      if (event.payload.kind === 'session-list-changed') {
        pendingRefresh.current.archivedBranches = true
      }
      pendingRefresh.current.sessionIds.add(sessionId)
      if (
        event.payload.kind === 'session-state-changed' ||
        event.payload.kind === 'session-list-changed'
      ) {
        pendingRefresh.current.catalog = true
        pendingRefresh.current.queueSessionIds.add(sessionId)
      }
      schedule()
    })
    return () => {
      active = false
      clearPendingSessionHostRefresh(pendingRefresh.current)
      unsubscribe()
    }
  }, [activeSessionId, refreshCatalogSessions, queryClient, refreshSession, refreshSessionTree])
  useEffect(() => {
    return api.onSessionHostResyncRequired(() => {
      invalidateSessionHostResyncQueries(queryClient)
      void loadChatSessions()
      void loadSessionTrees()
      if (activeSessionId) {
        void refreshSession(activeSessionId)
        void refreshSessionTree(SessionId(String(activeSessionId)))
      }
    })
  }, [
    activeSessionId,
    loadChatSessions,
    loadSessionTrees,
    queryClient,
    refreshSession,
    refreshSessionTree,
  ])
}
