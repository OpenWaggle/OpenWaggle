import type { SessionId } from '@shared/types/brand'
import type { SessionWorkspace, SessionWorkspaceSelection } from '@shared/types/session'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  forgetTranscriptNodeCache,
  NEWEST_TRANSCRIPT_WINDOW,
  restoreTranscriptWindow,
  sameWorkspaceSelection,
  type TranscriptWindowTarget,
  transcriptWindowRequest,
} from '../lib/session-workspace-window'
import { restoredFreshRead } from './session-workspace-read-failure'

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
  /** Drops it once it is too old to stand in for the open; set when it lands. */
  expiry: ReturnType<typeof setTimeout> | undefined
}

const workspacePrefetches = new Map<SessionId, WorkspacePrefetch>()

/** Forgets a Session's prefetched workspace, and the timer that would have dropped it. */
export function dropWorkspacePrefetch(sessionId: SessionId) {
  const prefetch = workspacePrefetches.get(sessionId)
  if (!prefetch) return
  clearTimeout(prefetch.expiry)
  workspacePrefetches.delete(sessionId)
}

/** Its age decides, not only its timer: a hidden window may run the timer late. */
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
    expiry: undefined,
  }
  dropWorkspacePrefetch(sessionId)
  workspacePrefetches.set(sessionId, prefetch)
  while (workspacePrefetches.size > MAX_PREFETCHED_WORKSPACES) {
    const oldest = workspacePrefetches.keys().next().value
    if (oldest === undefined) break
    dropWorkspacePrefetch(oldest)
  }
  const isHeld = () => workspacePrefetches.get(sessionId) === prefetch
  void prefetch.promise.then(
    () => {
      if (!isHeld()) return
      prefetch.landedAt = Date.now()
      prefetch.expiry = setTimeout(() => {
        if (isHeld()) workspacePrefetches.delete(sessionId)
      }, PREFETCHED_WORKSPACE_TTL_MS)
    },
    (err: unknown) => {
      if (isHeld()) workspacePrefetches.delete(sessionId)
      // The open reads it again and reports a failure itself.
      logger.warn('Failed to prefetch session workspace', {
        sessionId: String(sessionId),
        message: err instanceof Error ? err.message : String(err),
      })
    },
  )
}

/** Forgets every prefetch and its timer (tests start from none). */
export function forgetAllWorkspacePrefetches() {
  for (const prefetch of workspacePrefetches.values()) clearTimeout(prefetch.expiry)
  workspacePrefetches.clear()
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
  dropWorkspacePrefetch(sessionId)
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

/**
 * Reads the workspace's transcript window, putting back the content of entries this window
 * already holds. When one of those is missing, it reads again without naming held nodes.
 */
async function readWorkspace(
  sessionId: SessionId,
  selection: SessionWorkspaceSelection | undefined,
  loaded: SessionWorkspace | null,
  target: TranscriptWindowTarget,
) {
  const request = transcriptWindowRequest({ sessionId, loaded, target })
  const workspace = await api.getSessionWorkspace(sessionId, selection, request)
  if (!workspace) {
    forgetTranscriptNodeCache(sessionId)
    return null
  }
  const restored = restoreTranscriptWindow(sessionId, workspace)
  if (restored) return restored
  forgetTranscriptNodeCache(sessionId)
  const { cached: _cached, ...uncached } = request
  return restoredFreshRead(sessionId, await api.getSessionWorkspace(sessionId, selection, uncached))
}

/**
 * The read a Session's workspace uses: the prefetch of a hovered or focused row when the Session
 * opens on the default selection with nothing loaded, else its own read. Any other read of the
 * Session drops its prefetch, so only the open that first shows it takes one, never a refresh,
 * another selection's read or a read after a failure (#547). `landed` marks a prefetch that
 * landed before the open, which may be behind the Host.
 */
export function workspaceRead(input: {
  readonly sessionId: SessionId
  readonly selection: SessionWorkspaceSelection | undefined
  readonly loaded: SessionWorkspace | null
  /** The route's read of the Session it opens: the one read that may take its prefetch. */
  readonly opening: boolean
  readonly afterFailure: boolean
  /** How far back the window reaches, read when each read starts. */
  readonly target: () => TranscriptWindowTarget
}) {
  const { sessionId, selection, loaded, opening, afterFailure, target } = input
  const prefetched =
    opening &&
    !afterFailure &&
    loaded === null &&
    sameWorkspaceSelection(selection, OPENING_SELECTION)
      ? takeWorkspacePrefetch(sessionId, () => readWorkspace(sessionId, selection, null, target()))
      : null
  if (!prefetched) dropWorkspacePrefetch(sessionId)
  return (
    prefetched ?? {
      landed: () => false,
      read: readWorkspace(sessionId, selection, loaded, target()),
    }
  )
}
