import type { SessionId } from '@shared/types/brand'
import { create } from 'zustand'
import type { HostLostRun } from '../lib/host-lost-run'
import { useSessionStatusStore } from './session-status-store'

/**
 * The Runs this window settled because the Session Host exited while they ran. The Host's own
 * record of each comes once a Host starts again: it marks the Run interrupted by Host loss, and
 * its newer record replaces this one (`hostLostRunShown`). A Run the Session starts next clears it.
 *
 * `watchedSince` keeps when this window first saw each Session's Run working, as a Host reported
 * it. A Host records an interruption only when it starts after one that died with the Run, so a
 * record newer than that moment means the Host died while this window was open, even when the
 * window noticed only after the next Host was up (`useShownInterruptedRun`).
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
  watchedSince: new Map(),
  markWatched: (id) =>
    set((state) => {
      if (state.watchedSince.has(id)) return state
      const watchedSince = new Map(state.watchedSince)
      watchedSince.set(id, Date.now())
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
