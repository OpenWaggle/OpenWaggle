import type { ChangeRequestLinkedSessions } from '@shared/types/change-request-linked-sessions'
import {
  linkedChangeRequestIdentityFromUrl,
  linkedChangeRequestKey,
} from '@shared/utils/change-request-url'
import { type QueryClient, type QueryKey } from '@tanstack/react-query'
import { api } from '@/shared/lib/ipc'
import { sharedQuerySubscription, useSharedQuerySubscription } from './shared-query-subscription'
import { changeRequestPageKeys } from './change-request-page-keys'
import { changeRequestQueryKeys } from './linked-change-request-keys'
import { readRoundsNow, readRoundsSoon, stopReadRounds } from './change-request-read-rounds'

/*
 * Keeps the Pull requests page, the Sidebar's figure and the inspector's reads current. The Host
 * publishes the sessionless `change-requests-changed` for a request whose state the change-request
 * service saw change, a done write from any window or Run included: the reads of that request are
 * read again at once, and the lists and the figure, whose rows may show it, at most once in
 * `LIST_REFRESH_MS`. Those are host-wide searches (GitHub allows 30 a minute), and a change the
 * Host's watch saw drops the host's cached lists, so a burst of events would otherwise search
 * again for each. A Session's links changing reads the rows' linked Sessions again, and so does a
 * Session they show being deleted, archived or unarchived. Every hook of the page shares one
 * subscription per query client, held while any is mounted.
 */

/** How long the lists and the figure wait for more changes before they are read again. */
export const LIST_REFRESH_MS = 5000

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

/** Reads these requests' sections again, the shown ones at once. */
export function invalidateChangeRequestReads(queryClient: QueryClient, keys: Iterable<string>) {
  const changed = new Set(keys)
  return queryClient.invalidateQueries({
    predicate: (query) => isChangedRead(query.queryKey, changed),
  })
}

/**
 * Reads these requests' sections again at once, as a write does; the events that follow within
 * `READ_ROUND_GAP_MS` of the round settling join one more round (`change-request-read-rounds`).
 */
export function readChangeRequestsNow(queryClient: QueryClient, keys: Iterable<string>) {
  return readRoundsNow(queryClient, keys, (changed) =>
    invalidateChangeRequestReads(queryClient, changed),
  )
}

/** Reads the lists and the figure again, which may show any request. */
export function invalidateChangeRequestLists(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.lists }),
    queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.figure }),
  ])
}

/** Reads again what a change of these requests can change. */
export function invalidateChangedChangeRequests(queryClient: QueryClient, keys: Iterable<string>) {
  return Promise.all([
    invalidateChangeRequestReads(queryClient, keys),
    invalidateChangeRequestLists(queryClient),
  ])
}

/** A Session's Workspace is not on disk before these stages of its launch. */
const BEFORE_WORKTREE: ReadonlySet<string> = new Set([
  'preparing-workspace',
  'fetching-base',
  'checking-out-files',
])

function showsSession(data: ChangeRequestLinkedSessions | undefined, sessionId: string) {
  return (
    data?.requests.some((request) =>
      request.sessions.some((session) => session.sessionId === sessionId),
    ) ?? false
  )
}

/** The changes of a Session that the linked Sessions show: gone, or `archived` turned. */
const LINK_SHOWN_CHANGES: ReadonlySet<string> = new Set(['deleted', 'archived', 'unarchived'])

/** Reads again the linked Sessions that show this Session, which was deleted or (un)archived. */
function readSessionLinksAgain(queryClient: QueryClient, sessionId: string) {
  const reads = queryClient.getQueriesData<ChangeRequestLinkedSessions>({
    queryKey: changeRequestPageKeys.linkedSessionsRoot,
  })
  for (const [queryKey, data] of reads) {
    if (showsSession(data, sessionId)) {
      void queryClient.invalidateQueries({ queryKey, exact: true })
    }
  }
}

/**
 * Reads again the linked Sessions that show a Session whose worktree came to be, and every read
 * not answered yet: until then the Host answers `onRequestBranch` false ("Open in Changes"). Once
 * per Session and worktree path.
 */
function followWorktreeLaunches(queryClient: QueryClient) {
  const born = new Map<string, string>()
  return api.onWorktreeLaunch(({ sessionId, launch }) => {
    const path = launch?.worktreePath
    if (path === undefined || BEFORE_WORKTREE.has(launch?.stage ?? '')) return
    if (born.get(sessionId) === path) return
    born.set(sessionId, path)
    const reads = queryClient.getQueriesData<ChangeRequestLinkedSessions>({
      queryKey: changeRequestPageKeys.linkedSessionsRoot,
    })
    for (const [queryKey, data] of reads) {
      // A read in flight may have asked Git before the worktree was born, so it reads again. React
      // Query joins a first read in flight instead of starting another, hence the cancel.
      const inFlight = queryClient.getQueryState(queryKey)?.fetchStatus === 'fetching'
      if (inFlight || data === undefined || showsSession(data, sessionId)) {
        void queryClient
          .cancelQueries({ queryKey, exact: true })
          .then(() => queryClient.invalidateQueries({ queryKey, exact: true }))
      }
    }
  })
}

function subscribe(queryClient: QueryClient) {
  const pending = new Set<string>()
  let scheduled = false
  let active = true
  let listRefresh: ReturnType<typeof setTimeout> | null = null
  // The Host gathers one request's changes; several requests still come in a burst.
  const flush = () => {
    scheduled = false
    if (!active || pending.size === 0) return
    const keys = [...pending]
    pending.clear()
    readRoundsSoon(queryClient, keys, (changed) =>
      invalidateChangeRequestReads(queryClient, changed),
    )
    listRefresh ??= setTimeout(() => {
      listRefresh = null
      void invalidateChangeRequestLists(queryClient)
    }, LIST_REFRESH_MS)
  }
  const stopEvents = api.onSessionHostEvent((event) => {
    // A Session's links or watches changed: the rows' linked Sessions may have too.
    if (event.payload.kind === 'session-change-requests-changed') {
      void queryClient.invalidateQueries({ queryKey: changeRequestPageKeys.linkedSessionsRoot })
      return
    }
    if (
      event.payload.kind === 'session-list-changed' &&
      LINK_SHOWN_CHANGES.has(event.payload.change)
    ) {
      readSessionLinksAgain(queryClient, event.payload.sessionId)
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
  const stopLaunches = followWorktreeLaunches(queryClient)
  return () => {
    active = false
    if (listRefresh !== null) clearTimeout(listRefresh)
    stopReadRounds(queryClient)
    stopEvents()
    stopResync()
    stopLaunches()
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
