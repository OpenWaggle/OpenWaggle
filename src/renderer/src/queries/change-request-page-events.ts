import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { type QueryClient, type QueryKey } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { sharedQuerySubscription, useSharedQuerySubscription } from './shared-query-subscription'
import { changeRequestPageKeys } from './change-request-page-keys'
import { changeRequestQueryKeys } from './linked-change-request-keys'

/*
 * Keeps the Pull requests page, the Sidebar's figure and the inspector's reads current. The Host
 * publishes the sessionless `change-requests-changed` for a request whose state the change-request
 * service saw change: the reads of that request are read again, and so are the lists and the
 * figure, whose rows may show it. A Session's links changing reads the rows' linked Sessions again. Every hook of the page shares one subscription per query client,
 * held while any is mounted.
 */

/** The key a cached read's URL names, as the Host keys the event. */
function keyOfUrl(url: unknown) {
  if (typeof url !== 'string') return null
  const identity = linkedChangeRequestIdentityFromUrl(url)
  return identity === null ? null : linkedChangeRequestKey(identity)
}

function isChangedRead(queryKey: QueryKey, keys: ReadonlySet<string>) {
  const [root, url] = queryKey
  if (root !== changeRequestQueryKeys.changeRequestReads[0]) return false
  const key = keyOfUrl(url)
  return key !== null && keys.has(key)
}

/** Reads again what a change of these requests can change. */
export function invalidateChangedChangeRequests(queryClient: QueryClient, keys: Iterable<string>) {
  const changed = new Set(keys)
  return Promise.all([
    queryClient.invalidateQueries({ predicate: (query) => isChangedRead(query.queryKey, changed) }),
    queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.lists }),
    queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.figure }),
  ])
}

function subscribe(queryClient: QueryClient) {
  const pending = new Set<string>()
  let scheduled = false
  let active = true
  // The Host gathers one request's changes; several requests still come in a burst.
  const flush = () => {
    scheduled = false
    if (!active || pending.size === 0) return
    const keys = [...pending]
    pending.clear()
    void invalidateChangedChangeRequests(queryClient, keys)
  }
  const stopEvents = api.onSessionHostEvent((event) => {
    // A Session's links or watches changed: the rows' linked Sessions may have too.
    if (event.payload.kind === 'session-change-requests-changed') {
      void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.linkedSessionsRoot })
      return
    }
    if (event.payload.kind !== 'change-requests-changed') return
    pending.add(event.payload.key)
    if (scheduled) return
    scheduled = true
    queueMicrotask(flush)
  })
  // Events were missed: every read may be stale.
  const stopResync = api.onSessionHostResyncRequired(() => {
    void queryClient.invalidateQueries({ queryKey: changeRequestQueryKeys.changeRequestReads })
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.lists })
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.figure })
    void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.linkedSessionsRoot })
  })
  return () => {
    active = false
    stopEvents()
    stopResync()
    // No event reaches these until a reader mounts again, so that reader reads them again.
    for (const queryKey of [
      changeRequestPageKeys.lists,
      changeRequestPageKeys.figure,
      changeRequestPageKeys.linkedSessionsRoot,
    ]) {
      void queryClient.invalidateQueries({ queryKey, refetchType: 'none' })
    }
  }
}

const CHANGE_REQUEST_PAGE_EVENTS = sharedQuerySubscription(subscribe)

/** Holds the shared `change-requests-changed` subscription while the calling component is mounted. */
export function useChangeRequestPageEvents() {
  useSharedQuerySubscription(CHANGE_REQUEST_PAGE_EVENTS)
}
