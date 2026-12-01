import type { WorkingPath } from '@shared/types/brand'
import type { GitRunStackedActionResult } from '@shared/types/git'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('git-working-tree-changes')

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
 *
 * Each listener runs on its own: a throwing one is logged and never reaches the caller, which may
 * be announcing from a `finally` that still has to return the action's result.
 */
export function announceWorkingTreeChanged(workingPath: WorkingPath) {
  for (const listener of listeners) {
    try {
      listener(workingPath)
    } catch (error) {
      logger.warn('A working-tree change listener failed', { error: String(error) })
    }
  }
}

/**
 * Whether a stacked action may have changed its tree: anything but a cancel that committed
 * nothing. A failure may still have staged its paths, or committed before a later push or change
 * request failed, and forgetting a picture that was still right only costs a loading state.
 */
export function stackedActionMayHaveChangedTree(result: GitRunStackedActionResult) {
  return result.ok || result.commit != null || result.code !== 'cancelled'
}
