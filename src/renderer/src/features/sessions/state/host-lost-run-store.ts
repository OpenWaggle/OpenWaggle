import { SessionId } from '@shared/types/brand'
import { create } from 'zustand'
import { createRendererLogger } from '@/shared/lib/logger'
import type { HostLostRun } from '../lib/host-lost-run'
import { useSessionStatusStore } from './session-status-store'

const logger = createRendererLogger('host-lost-run-store')

/**
 * `watchedSince`, mirrored in `sessionStorage`: it lasts exactly as long as the window and
 * survives a reload of it, so a reloaded window still words a Run the Host stopped while it was
 * open for the Session Host stopping. A new window starts empty, as a reopened app does.
 */
const WATCHED_SINCE_STORAGE_KEY = 'openwaggle:host-lost-run-watched-since'

function readWatchedSince() {
  const watchedSince = new Map<SessionId, number>()
  try {
    const stored = window.sessionStorage.getItem(WATCHED_SINCE_STORAGE_KEY)
    const parsed: unknown = stored === null ? null : JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return watchedSince
    for (const [id, at] of Object.entries(parsed)) {
      if (id.length > 0 && typeof at === 'number' && Number.isFinite(at)) {
        watchedSince.set(SessionId(id), at)
      }
    }
  } catch (error) {
    logger.warn('Could not read when this window first saw its Sessions run', {
      error: String(error),
    })
  }
  return watchedSince
}

function persistWatchedSince(watchedSince: ReadonlyMap<SessionId, number>) {
  try {
    window.sessionStorage.setItem(
      WATCHED_SINCE_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(watchedSince)),
    )
  } catch (error) {
    logger.warn('Could not keep when this window first saw its Sessions run', {
      error: String(error),
    })
  }
}

/**
 * The Runs this window settled because the Session Host exited while they ran. The Host's own
 * record of each comes once a Host starts again: it marks the Run interrupted by Host loss, and
 * its newer record replaces this one (`hostLostRunShown`). A Run the Session starts next clears it.
 *
 * `watchedSince` keeps when this window first saw each Session's Run working, as a Host reported
 * it. A Host records an interruption only when it starts after one that died with the Run, so a
 * record newer than that moment means the Host died while this window was open, even when the
 * window noticed only after the next Host was up (`useShownInterruptedRun`). It survives a reload
 * of the window.
 */
interface HostLostRunState {
  readonly runs: ReadonlyMap<SessionId, HostLostRun>
  readonly watchedSince: ReadonlyMap<SessionId, number>
  readonly markLost: (id: SessionId, runId: string | undefined) => void
  readonly markWatched: (id: SessionId) => void
  readonly clear: (id: SessionId) => void
}

export const useHostLostRunStore = create<HostLostRunState>((set) => ({
  runs: new Map(),
  watchedSince: readWatchedSince(),
  markWatched: (id) =>
    set((state) => {
      if (state.watchedSince.has(id)) return state
      const watchedSince = new Map(state.watchedSince)
      watchedSince.set(id, Date.now())
      persistWatchedSince(watchedSince)
      return { watchedSince }
    }),
  markLost: (id, runId) =>
    set((state) => {
      const runs = new Map(state.runs)
      runs.set(id, { ...(runId === undefined ? {} : { runId }), lostAt: Date.now() })
      return { runs }
    }),
  clear: (id) =>
    set((state) => {
      if (!state.runs.has(id)) return state
      const runs = new Map(state.runs)
      runs.delete(id)
      return { runs }
    }),
}))

/**
 * Settles a Run main reported lost with its Host: the Session is no longer working, and it reads
 * as interrupted rather than done, so it gets no unread "Done".
 */
export function settleRunLostWithHost(id: SessionId, runId: string | undefined) {
  const statuses = useSessionStatusStore.getState()
  statuses.setStatus(id, 'idle', statuses.statusUpdatedAt.get(id) ?? 0)
  useHostLostRunStore.getState().markLost(id, runId)
}
