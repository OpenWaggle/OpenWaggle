import { SessionId } from '@shared/types/brand'
import type { LinkedChangeRequest } from '@shared/types/linked-change-request'
import { type QueryClient, type QueryKey, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api } from '@/shared/lib/ipc'
import { changeRequestQueryKeys } from './linked-change-request-keys'
import { queryKeys } from './query-keys'

/*
 * Keeps Linked change request queries current. The Host publishes `session-change-requests-changed`
 * for a Session whose links, a link's snapshot or a watch changed; only that Session's links, the
 * summaries that cover it, the checks and conversation of its cached requests, and its Change
 * request inspector's panel (whose merge verdict must agree with those checks) are read again.
 * Every hook that reads them shares one subscription per query client, held while any is mounted.
 */

interface ChangedSessions {
  readonly sessions: ReadonlySet<string>
  readonly urls: ReadonlySet<string>
}

function isChangedSessionsKey(queryKey: QueryKey, changed: ChangedSessions) {
  const [root, kind, scope] = queryKey
  // The inspector's panel, keyed by Session first (`use-change-request-panel-controller.ts`).
  if (root === queryKeys.changeRequestPanels[0]) {
    return typeof kind === 'string' && changed.sessions.has(kind)
  }
  if (root === changeRequestQueryKeys.changeRequestReads[0]) {
    return typeof kind === 'string' && changed.urls.has(kind)
  }
  if (root !== changeRequestQueryKeys.linkedChangeRequests[0]) return false
  if (kind === 'session') return typeof scope === 'string' && changed.sessions.has(scope)
  if (kind !== 'summaries') return false
  // A read of every Session's links may now include this one.
  if (scope === null) return true
  return (
    Array.isArray(scope) && scope.some((id) => typeof id === 'string' && changed.sessions.has(id))
  )
}

/** Reads again what a change of these Sessions' links can change. */
export function invalidateLinkedChangeRequestSessions(
  queryClient: QueryClient,
  sessionIds: Iterable<string>,
) {
  const sessions = new Set(sessionIds)
  const urls = new Set<string>()
  for (const sessionId of sessions) {
    const links = queryClient.getQueryData<readonly LinkedChangeRequest[]>(
      changeRequestQueryKeys.sessionLinkedChangeRequests(SessionId(sessionId)),
    )
    for (const link of links ?? []) urls.add(link.identity.url)
  }
  return queryClient.invalidateQueries({
    predicate: (query) => isChangedSessionsKey(query.queryKey, { sessions, urls }),
  })
}

function subscribe(queryClient: QueryClient) {
  const pending = new Set<string>()
  let scheduled = false
  let active = true
  // Events arrive in bursts (one per Session a snapshot reaches): read once per microtask.
  const flush = () => {
    scheduled = false
    if (!active || pending.size === 0) return
    const sessions = [...pending]
    pending.clear()
    void invalidateLinkedChangeRequestSessions(queryClient, sessions)
  }
  const stopEvents = api.onSessionHostEvent((event) => {
    if (event.payload.kind !== 'session-change-requests-changed') return
    pending.add(event.payload.sessionId)
    if (scheduled) return
    scheduled = true
    queueMicrotask(flush)
  })
  // Events were missed: every link and read may be stale.
  const stopResync = api.onSessionHostResyncRequired(() => {
    void queryClient.invalidateQueries({ queryKey: changeRequestQueryKeys.linkedChangeRequests })
    void queryClient.invalidateQueries({ queryKey: changeRequestQueryKeys.changeRequestReads })
  })
  return () => {
    active = false
    stopEvents()
    stopResync()
    // No event reaches these until a reader mounts again, so that reader reads them again.
    void queryClient.invalidateQueries({
      queryKey: changeRequestQueryKeys.linkedChangeRequests,
      refetchType: 'none',
    })
  }
}

interface Subscription {
  consumers: number
  readonly stop: () => void
}

const subscriptions = new WeakMap<QueryClient, Subscription>()

/** Holds the shared subscription while the calling component is mounted. */
export function useLinkedChangeRequestEvents() {
  const queryClient = useQueryClient()
  useEffect(() => {
    const existing = subscriptions.get(queryClient)
    if (existing) existing.consumers += 1
    else subscriptions.set(queryClient, { consumers: 1, stop: subscribe(queryClient) })
    return () => {
      const subscription = subscriptions.get(queryClient)
      if (!subscription) return
      subscription.consumers -= 1
      if (subscription.consumers > 0) return
      subscription.stop()
      subscriptions.delete(queryClient)
    }
  }, [queryClient])
}
