import type { SessionId } from '@shared/types/brand'
import type { SessionWorkspace, SessionWorkspaceSelection } from '@shared/types/session'
import { TRANSCRIPT_WINDOW_PAGE_ENTRIES } from '@shared/types/session-transcript-window'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  forgetTranscriptNodeCache,
  hasEarlierTranscript,
  NEWEST_TRANSCRIPT_WINDOW,
  restoreTranscriptWindow,
  sameWorkspaceSelection,
  type TranscriptWindowTarget,
  transcriptWindowRequest,
} from '../lib/session-workspace-window'
import type { SessionState } from './session-store'
import {
  forgetWorkspacePrefetch,
  OPENING_SELECTION,
  prefetchWorkspace,
  takeWorkspacePrefetch,
} from './session-workspace-prefetch'
import {
  joinOrStart,
  startedFlight,
  supersede,
  type WorkspaceFlight,
} from './session-workspace-flights'
import {
  landedReadFailure,
  NO_SESSION_SHOWN,
  rejectedReadState,
  restoredFreshRead,
} from './session-workspace-read-failure'

const logger = createRendererLogger('session-store')

export function handleStoreError(
  err: unknown,
  action: string,
  setError: (message: string) => void,
) {
  const message = err instanceof Error ? err.message : String(err)
  logger.error(`Failed to ${action}`, { message })
  setError(`Failed to ${action}: ${message}`)
}

type SessionSet = (partial: Partial<SessionState>) => void
type SessionGet = () => SessionState

/**
 * Reads the workspace's transcript window, putting back the content of entries this window
 * already holds. When one of those is missing, it reads again without naming held nodes.
 */
async function readWorkspace(
  sessionId: SessionId,
  selection: SessionWorkspaceSelection | undefined,
  loaded: SessionWorkspace | null,
) {
  const request = transcriptWindowRequest({ sessionId, loaded, target: windowTarget })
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
 * The read a Session's workspace uses: the prefetch of a hovered or focused row when it opens on
 * the default selection with nothing loaded, else its own read. `landed` marks a prefetch that
 * landed before the open, which may be behind the Host.
 */
function workspaceRead(
  sessionId: SessionId,
  selection: SessionWorkspaceSelection | undefined,
  loaded: SessionWorkspace | null,
  afterFailure: boolean,
) {
  if (afterFailure) forgetWorkspacePrefetch(sessionId)
  const prefetched =
    !afterFailure && loaded === null && sameWorkspaceSelection(selection, OPENING_SELECTION)
      ? takeWorkspacePrefetch(sessionId, () => readWorkspace(sessionId, selection, null))
      : null
  return prefetched ?? { landed: () => false, read: readWorkspace(sessionId, selection, loaded) }
}

let latestTreeRequestId = 0
let latestWorkspaceRequestId = 0

/**
 * How long a tree read waits before it reads. A Session becomes active a moment before the chat
 * route reads its workspace, which carries the tree: waiting lets that read serve both, instead of
 * moving the tree twice when a Session opens.
 */
export const SESSION_TREE_READ_GRACE_MS = 100

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds))
}

/**
 * The Session the view shows (#547): set when a view shows it, cleared when it shows none. Only
 * its workspace is read; a refresh of any other Session reads its tree alone.
 */
let viewSessionId: SessionId | null = null
let workspaceFlight: WorkspaceFlight | null = null
let treeFlight: WorkspaceFlight | null = null
/** The selection of the most recent workspace read, which tree refreshes keep. */
let lastWorkspaceRead: {
  readonly sessionId: SessionId
  readonly selection: SessionWorkspaceSelection | undefined
} | null = null
/** How far back the shown transcript window reaches; reset when the Session or selection changes. */
let windowTarget: TranscriptWindowTarget = NEWEST_TRANSCRIPT_WINDOW

function workspaceKey(sessionId: SessionId, selection: SessionWorkspaceSelection | undefined) {
  return `${String(sessionId)}|${String(selection?.branchId ?? '')}|${String(selection?.nodeId ?? '')}`
}

/**
 * A tree read for a Session whose workspace is not shown. It waits out the grace first and leaves
 * the tree to a workspace read that started meanwhile, which carries it.
 */
async function readTree(sessionId: SessionId, requestId: number, set: SessionSet) {
  try {
    await delay(SESSION_TREE_READ_GRACE_MS)
    if (requestId !== latestTreeRequestId) {
      // Wait for it when it is this Session's, so the caller still sees its tree once this ends.
      if (workspaceFlight?.sessionId === sessionId) await workspaceFlight.promise
      return
    }
    const activeSessionTree = await api.getSessionTree(sessionId)
    if (requestId !== latestTreeRequestId) return
    if (activeSessionTree && activeSessionTree.session.id !== sessionId) return
    set({ activeSessionTree, error: null })
  } catch (err) {
    if (requestId !== latestTreeRequestId) return
    handleStoreError(err, 'refresh session tree', (error) => set({ error }))
  }
}

/**
 * Reads the workspace a view shows and puts it in the store unless a later read started; the
 * flight it starts is what identical reads meanwhile share.
 */
function startWorkspaceRead(
  sessionId: SessionId,
  selection: SessionWorkspaceSelection | undefined,
  key: string,
  set: SessionSet,
  get: SessionGet,
) {
  const sameView =
    lastWorkspaceRead?.sessionId === sessionId &&
    sameWorkspaceSelection(lastWorkspaceRead.selection, selection)
  if (!sameView) windowTarget = NEWEST_TRANSCRIPT_WINDOW
  lastWorkspaceRead = { sessionId, selection }
  latestWorkspaceRequestId += 1
  latestTreeRequestId += 1
  const requestId = latestWorkspaceRequestId
  // A new read for a Session that failed is in flight: its old failure no longer stands, and a
  // hover's prefetch, read before or around the failure, is not what it reads.
  const failed = get().workspaceReadFailure?.sessionId === sessionId
  if (failed) set({ workspaceReadFailure: null })
  const shown = get().activeWorkspace
  const loaded = sameView && shown?.tree.session.id === sessionId ? shown : null
  const { landed, read } = workspaceRead(sessionId, selection, loaded, failed)
  const promise = read.then(
    (activeWorkspace) => {
      if (requestId !== latestWorkspaceRequestId) return
      if (activeWorkspace && activeWorkspace.tree.session.id !== sessionId) return
      set({
        activeWorkspace,
        activeSessionTree: activeWorkspace?.tree ?? null,
        error: null,
        workspaceReadFailure: landedReadFailure(sessionId, activeWorkspace),
      })
      // One that landed before the open may be behind the Host: read what changed since.
      if (landed() && activeWorkspace) {
        void get().refreshSessionWorkspace(sessionId, selection)
      }
    },
    (err: unknown) => {
      if (requestId !== latestWorkspaceRequestId) return
      handleStoreError(err, 'refresh session workspace', (error) => set({ error }))
      set(rejectedReadState(sessionId, err))
    },
  )
  const flight = startedFlight(key, sessionId, promise)
  workspaceFlight = supersede(workspaceFlight, flight)
  void promise.finally(() => {
    if (workspaceFlight === flight) workspaceFlight = null
  })
  return promise
}

/**
 * Shows no Session (a new chat). Reads in flight are superseded, and their flights go with them:
 * a view that opens the Session again must read it anew, never join a read whose result is dropped.
 */
function showNoSession(set: SessionSet) {
  latestTreeRequestId += 1
  latestWorkspaceRequestId += 1
  viewSessionId = null
  workspaceFlight = supersede(workspaceFlight, null)
  treeFlight = supersede(treeFlight, null)
  set(NO_SESSION_SHOWN)
  return Promise.resolve()
}

/**
 * A tree-only refresh, for any Session but the view's (a sidebar rename or pin, a Host event for a
 * Session left behind). It never touches the workspace reads, the shown workspace or its failure.
 */
function refreshTreeOnly(sessionId: SessionId, set: SessionSet) {
  const key = String(sessionId)
  return joinOrStart(treeFlight, key, () => {
    latestTreeRequestId += 1
    const promise = readTree(sessionId, latestTreeRequestId, set)
    const flight = startedFlight(key, sessionId, promise)
    treeFlight = supersede(treeFlight, flight)
    void promise.finally(() => {
      if (treeFlight === flight) treeFlight = null
    })
    return promise
  })
}

/** The Session store's tree and workspace reads (B5, ADR 0036). */
export function createSessionWorkspaceReads(set: SessionSet, get: SessionGet) {
  return {
    refreshSessionTree(sessionId: SessionId | null) {
      if (!sessionId) return showNoSession(set)
      if (sessionId !== viewSessionId) return refreshTreeOnly(sessionId, set)
      // The view's Session: its workspace carries the tree. This is also how Retry and a Host
      // event recover a failed read, with the selection the route asked for.
      const selection =
        lastWorkspaceRead?.sessionId === sessionId ? lastWorkspaceRead.selection : undefined
      return get().refreshSessionWorkspace(sessionId, selection)
    },

    refreshSessionWorkspace(sessionId, selection) {
      if (!sessionId) return showNoSession(set)
      if (sessionId !== viewSessionId) return refreshTreeOnly(sessionId, set)
      const key = workspaceKey(sessionId, selection)
      return joinOrStart(workspaceFlight, key, () =>
        startWorkspaceRead(sessionId, selection, key, set, get),
      )
    },

    prefetchSessionWorkspace(sessionId) {
      const shown = get().activeWorkspace?.tree.session.id === sessionId
      // A Session whose read failed reads anew on its next open, so a prefetch would go unused.
      const failed = get().workspaceReadFailure?.sessionId === sessionId
      if (shown || failed || workspaceFlight?.sessionId === sessionId) return
      prefetchWorkspace(sessionId)
    },

    showSessionWorkspace(sessionId, selection) {
      if (!sessionId) return get().refreshSessionWorkspace(null, selection)
      viewSessionId = sessionId
      const key = workspaceKey(sessionId, selection)
      // Already shown or being read: a view that mounts again (a project switch, a re-route to
      // the same Session) shows it as it is; changes since are refreshed by their own events.
      if (workspaceFlight?.key === key) return workspaceFlight.trailing ?? workspaceFlight.promise
      const shown = get().activeWorkspace
      if (
        shown?.tree.session.id === sessionId &&
        lastWorkspaceRead?.sessionId === sessionId &&
        workspaceKey(sessionId, lastWorkspaceRead.selection) === key
      ) {
        return Promise.resolve()
      }
      return get().refreshSessionWorkspace(sessionId, selection)
    },

    loadEarlierTranscript(sessionId) {
      const shown = get().activeWorkspace
      if (shown?.tree.session.id !== sessionId || !hasEarlierTranscript(shown)) {
        return Promise.resolve()
      }
      windowTarget = {
        minEntries: shown.transcriptPath.length + TRANSCRIPT_WINDOW_PAGE_ENTRIES,
        includeNodeId: null,
      }
      // A read already in flight started without this extent; never join it.
      if (workspaceFlight) workspaceFlight.joinable = false
      const selection =
        lastWorkspaceRead?.sessionId === sessionId ? lastWorkspaceRead.selection : undefined
      return get().refreshSessionWorkspace(sessionId, selection)
    },

    loadTranscriptThrough(sessionId, nodeId) {
      const shown = get().activeWorkspace
      if (shown?.tree.session.id !== sessionId || !hasEarlierTranscript(shown)) {
        return Promise.resolve()
      }
      if (shown.transcriptPath.some((entry) => entry.node.id === nodeId)) return Promise.resolve()
      windowTarget = { minEntries: windowTarget.minEntries, includeNodeId: nodeId }
      if (workspaceFlight) workspaceFlight.joinable = false
      const selection =
        lastWorkspaceRead?.sessionId === sessionId ? lastWorkspaceRead.selection : undefined
      return get().refreshSessionWorkspace(sessionId, selection)
    },
  } satisfies Pick<
    SessionState,
    | 'refreshSessionTree'
    | 'refreshSessionWorkspace'
    | 'showSessionWorkspace'
    | 'prefetchSessionWorkspace'
    | 'loadEarlierTranscript'
    | 'loadTranscriptThrough'
  >
}
