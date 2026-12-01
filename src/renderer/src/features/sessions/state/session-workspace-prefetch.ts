import type { SessionId } from '@shared/types/brand'
import type { SessionWorkspace, SessionWorkspaceSelection } from '@shared/types/session'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  NEWEST_TRANSCRIPT_WINDOW,
  restoreTranscriptWindow,
  transcriptWindowRequest,
} from '../lib/session-workspace-window'

const logger = createRendererLogger('session-store')

/** The selection a Session opens on: its last active branch and node, as the chat route asks. */
export const OPENING_SELECTION: SessionWorkspaceSelection = { branchId: null, nodeId: null }
/** How long a prefetched workspace stands in for the read of its Session's open. */
const PREFETCHED_WORKSPACE_TTL_MS = 30_000
/** Prefetched workspaces kept for Sessions not opened yet; past this the oldest is dropped. */
const MAX_PREFETCHED_WORKSPACES = 8

/**
 * A workspace read ahead of its Session's open (a hovered or focused row). It names no held nodes,
 * so its reply carries every entry's content and touches the node cache only once it is used.
 */
interface WorkspacePrefetch {
  readonly promise: Promise<SessionWorkspace | null>
  /** When the read landed; undefined while it is in flight. */
  landedAt: number | undefined
}

const workspacePrefetches = new Map<SessionId, WorkspacePrefetch>()

function isUsable(prefetch: WorkspacePrefetch) {
  return (
    prefetch.landedAt === undefined || Date.now() - prefetch.landedAt < PREFETCHED_WORKSPACE_TTL_MS
  )
}

/** Reads the workspace a Session opens on, unless a usable read of it is in flight or landed. */
export function prefetchWorkspace(sessionId: SessionId) {
  const existing = workspacePrefetches.get(sessionId)
  if (existing && isUsable(existing)) return
  const { cached: _cached, ...request } = transcriptWindowRequest({
    sessionId,
    loaded: null,
    target: NEWEST_TRANSCRIPT_WINDOW,
  })
  const prefetch: WorkspacePrefetch = {
    // Sent from a microtask, so a failure to send lands in the handler below, not in the caller.
    promise: Promise.resolve().then(() =>
      api.getSessionWorkspace(sessionId, OPENING_SELECTION, request),
    ),
    landedAt: undefined,
  }
  workspacePrefetches.delete(sessionId)
  workspacePrefetches.set(sessionId, prefetch)
  while (workspacePrefetches.size > MAX_PREFETCHED_WORKSPACES) {
    const oldest = workspacePrefetches.keys().next().value
    if (oldest === undefined) break
    workspacePrefetches.delete(oldest)
  }
  void prefetch.promise.then(
    () => {
      prefetch.landedAt = Date.now()
    },
    (err: unknown) => {
      if (workspacePrefetches.get(sessionId) === prefetch) workspacePrefetches.delete(sessionId)
      // The open reads it again and reports a failure itself.
      logger.warn('Failed to prefetch session workspace', {
        sessionId: String(sessionId),
        message: err instanceof Error ? err.message : String(err),
      })
    },
  )
}

/** Drops a Session's prefetch, so a read after its failure reads anew (#547). */
export function forgetWorkspacePrefetch(sessionId: SessionId) {
  workspacePrefetches.delete(sessionId)
}

/**
 * The prefetched workspace an open uses instead of reading: the read in flight, which the open
 * shares, or one that landed recently. Taken once; null when there is none or it is too old.
 * `readAgain` reads it anew should the reply not restore, which a reply with all content never does.
 */
export function takeWorkspacePrefetch(
  sessionId: SessionId,
  readAgain: () => Promise<SessionWorkspace | null>,
) {
  const prefetch = workspacePrefetches.get(sessionId)
  if (!prefetch) return null
  workspacePrefetches.delete(sessionId)
  if (!isUsable(prefetch)) return null
  const landedBefore = prefetch.landedAt !== undefined
  let served = false
  // A failed prefetch is the hover's, not the open's: the open reads again and reports its own.
  // One that found no Session is never served either: the open reads for itself (#547).
  const read = prefetch.promise.then((workspace) => {
    const restored = workspace ? restoreTranscriptWindow(sessionId, workspace) : null
    served = restored !== null
    return restored ?? readAgain()
  }, readAgain)
  // Only a served prefetch that landed before the open may be behind the Host; a read anew is not.
  return { landed: () => landedBefore && served, read }
}
