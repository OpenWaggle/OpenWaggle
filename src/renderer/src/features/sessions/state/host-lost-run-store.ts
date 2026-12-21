import { SessionBranchId, type SessionId } from '@shared/types/brand'
import { create } from 'zustand'
import type { HostLostRun } from '../lib/host-lost-run'
import {
  DISMISSED_BRANCH_STORAGE_KEY,
  finiteNumber,
  nonEmptyString,
  persistSessionMap,
  readSessionMap,
  WATCHED_SINCE_STORAGE_KEY,
} from './host-lost-run-storage'
import { useSessionStatusStore } from './session-status-store'

/**
 * The Runs this window settled because the Session Host exited while they ran. The Host's own
 * record of each comes once a Host starts again: it marks the Run interrupted by Host loss, and
 * its newer record replaces this one (`hostLostRunShown`). A Run the Session starts next clears it,
 * and its dismissed branch.
 *
 * `watchedSince` keeps when this window first saw each Session's Run working, as a Host reported
 * it. A Host records an interruption only when it starts after one that died with the Run, so a
 * record newer than that moment means the Host died while this window was open, even when the
 * window noticed only after the next Host was up (`useShownInterruptedRun`).
 *
 * `dismissedBranches` keeps the branch of an interrupted Run whose card the person dismissed:
 * Dismiss deletes the Host's record, which named the branch, while the Session's latest Run still
 * reads as lost with its Host, and only that branch's turn reads "Interrupted"
 * (`useLatestRunLostWithHost`). Both survive a reload of the window (`host-lost-run-storage.ts`).
 */
interface HostLostRunState {
  readonly runs: ReadonlyMap<SessionId, HostLostRun>
  readonly watchedSince: ReadonlyMap<SessionId, number>
  readonly dismissedBranches: ReadonlyMap<SessionId, SessionBranchId>
  readonly markLost: (id: SessionId, runId: string | undefined) => void
  readonly markWatched: (id: SessionId) => void
  readonly markDismissed: (id: SessionId, branchId: SessionBranchId) => void
  readonly clear: (id: SessionId) => void
}

export const useHostLostRunStore = create<HostLostRunState>((set) => ({
  runs: new Map(),
  watchedSince: readSessionMap(WATCHED_SINCE_STORAGE_KEY, finiteNumber),
  dismissedBranches: readSessionMap(DISMISSED_BRANCH_STORAGE_KEY, (value) => {
    const branchId = nonEmptyString(value)
    return branchId === undefined ? undefined : SessionBranchId(branchId)
  }),
  markWatched: (id) =>
    set((state) => {
      if (state.watchedSince.has(id)) return state
      const watchedSince = new Map(state.watchedSince)
      watchedSince.set(id, Date.now())
      persistSessionMap(WATCHED_SINCE_STORAGE_KEY, watchedSince)
      return { watchedSince }
    }),
  markDismissed: (id, branchId) =>
    set((state) => {
      const dismissedBranches = new Map(state.dismissedBranches)
      dismissedBranches.set(id, branchId)
      persistSessionMap(DISMISSED_BRANCH_STORAGE_KEY, dismissedBranches)
      return { dismissedBranches }
    }),
  markLost: (id, runId) =>
    set((state) => {
      const runs = new Map(state.runs)
      runs.set(id, { ...(runId === undefined ? {} : { runId }), lostAt: Date.now() })
      return { runs }
    }),
  clear: (id) =>
    set((state) => {
      if (!state.runs.has(id) && !state.dismissedBranches.has(id)) return state
      const runs = new Map(state.runs)
      runs.delete(id)
      const dismissedBranches = new Map(state.dismissedBranches)
      if (dismissedBranches.delete(id)) {
        persistSessionMap(DISMISSED_BRANCH_STORAGE_KEY, dismissedBranches)
      }
      return { runs, dismissedBranches }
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
