import type { WorkingPath } from '@shared/types/brand'
import type { GitRunStackedActionResult } from '@shared/types/git'

type WorkingTreeChangeListener = (workingPath: WorkingPath) => void

const listeners = new Set<WorkingTreeChangeListener>()

/** Hears every change the app itself made to a working tree. Returns the unsubscribe. */
export function onWorkingTreeChanged(listener: WorkingTreeChangeListener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Announce that the app changed `workingPath`: a commit, revert or stage, from whichever surface
 * ran it. What a surface remembered about that tree's changes is stale from here (the diff
 * panel's per-scope memory, #547). A change made outside the app is seen by each surface's own
 * refresh instead.
 */
export function announceWorkingTreeChanged(workingPath: WorkingPath) {
  for (const listener of listeners) listener(workingPath)
}

/**
 * Whether a stacked action may have changed its tree: anything but a cancel that committed
 * nothing. A failure may still have staged its paths, or committed before a later push or change
 * request failed, and forgetting a picture that was still right only costs a loading state.
 */
export function stackedActionMayHaveChangedTree(result: GitRunStackedActionResult) {
  return result.ok || result.commit != null || result.code !== 'cancelled'
}
