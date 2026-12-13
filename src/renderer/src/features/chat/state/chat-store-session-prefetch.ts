import type { SessionId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { observeSessionReads } from './chat-store-session-reads'
import type { ChatState } from './chat-store-types'
import { withPendingSessionModel } from './session-model-writes'

type ChatSet = (partial: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)) => void
type ChatGet = () => ChatState

const logger = createRendererLogger('session-prefetch')

/**
 * Details read ahead of an open, so pointing at a row does not fill memory with every Session it
 * passed. Past this many, the oldest one nobody opened is dropped and read again if opened.
 */
const MAX_PREFETCHED_SESSION_DETAILS = 16

interface DetailPrefetch {
  readonly promise: Promise<SessionDetail | null>
  /** Current while no read of the Session started and nothing changed it since this was sent. */
  readonly reads: ReturnType<typeof observeSessionReads>
}

const detailPrefetches = new Map<SessionId, DetailPrefetch>()
/** Details cached by a prefetch and not opened since, oldest first. */
const prefetchedOnly = new Set<SessionId>()

/**
 * The prefetch read of a Session's detail still in flight, for an open to share instead of
 * reading again. None when nothing is in flight, or a read of the Session started or the Session
 * changed after it was sent: that read is newer, and the open would show the older reply.
 */
export function joinSessionDetailPrefetch(id: SessionId) {
  const prefetch = detailPrefetches.get(id)
  return prefetch?.reads.isCurrent() ? prefetch.promise : null
}

/** An opened Session's detail stays cached like any other: it is no longer a prefetch's. */
export function keepSessionDetail(id: SessionId) {
  prefetchedOnly.delete(id)
}

function evictUnopenedDetails(set: ChatSet, get: ChatGet) {
  const evicted: SessionId[] = []
  while (prefetchedOnly.size > MAX_PREFETCHED_SESSION_DETAILS) {
    const oldest = prefetchedOnly.values().next().value
    if (oldest === undefined) break
    prefetchedOnly.delete(oldest)
    if (get().activeSessionId !== oldest) evicted.push(oldest)
  }
  if (evicted.length === 0) return
  set((state) => {
    const sessionById = new Map(state.sessionById)
    for (const id of evicted) sessionById.delete(id)
    return { sessionById }
  })
}

/** Puts a prefetched detail in the cache; nothing else on screen reads it until it is opened. */
function cachePrefetchedDetail(session: SessionDetail, set: ChatSet, get: ChatGet) {
  const id = session.id
  const current = get()
  if (current.activeSessionId === id || current.sessionById.has(id)) return
  set((state) => ({ sessionById: new Map(state.sessionById).set(id, session) }))
  prefetchedOnly.add(id)
  evictUnopenedDetails(set, get)
}

/**
 * Reads a Session's detail into the cache an open reads (`sessionById`), so the first open paints
 * the Session at once. Never changes the active Session or anything shown: it skips the open
 * Session, one already cached or known missing, and one whose read is in flight. A reply that a
 * newer read or a change of the Session overtook is dropped, as is a Session the Host no longer has.
 */
export function prefetchSessionDetail(id: SessionId, set: ChatSet, get: ChatGet) {
  const state = get()
  if (
    state.activeSessionId === id ||
    state.sessionById.has(id) ||
    state.missingSessionIds.has(id) ||
    detailPrefetches.has(id)
  ) {
    return
  }
  const reads = observeSessionReads(id)
  // Sent from a microtask, so a failure to send lands in the handler below, not in the caller's event.
  const promise = Promise.resolve().then(() => api.getSessionDetail(id))
  detailPrefetches.set(id, { promise, reads })
  const settle = () => {
    if (detailPrefetches.get(id)?.promise === promise) detailPrefetches.delete(id)
  }
  void promise.then(
    (session) => {
      settle()
      if (session && reads.isCurrent()) {
        cachePrefetchedDetail(withPendingSessionModel(session), set, get)
      }
    },
    (error: unknown) => {
      settle()
      // The open reads it again and reports a failure itself.
      logger.warn('Failed to prefetch session detail', {
        sessionId: String(id),
        message: error instanceof Error ? error.message : String(error),
      })
    },
  )
}
