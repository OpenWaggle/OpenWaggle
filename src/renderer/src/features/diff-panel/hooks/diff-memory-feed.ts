import { forgetDiffsOfTree } from './diff-panel-diffs-state'

type TreeChangeSubscription = (
  listener: (payload: { readonly workingPath: string }) => void,
) => () => void

let stopFeeding: (() => void) | null = null

/**
 * Feed main's `git:working-tree-changed` broadcasts to the diff memory, once, for the renderer's
 * life (#547). `subscribe` is the preload's `onGitWorkingTreeChanged`, passed in because the test
 * setup imports this module before any test mocks the preload.
 */
export function feedDiffMemoryFromTreeChanges(subscribe: TreeChangeSubscription) {
  stopFeeding ??= subscribe(({ workingPath }) => forgetDiffsOfTree(workingPath))
}

/** Stops the feed; the test setup calls it after each test, so the next test's preload feeds it. */
export function stopFeedingDiffMemory() {
  stopFeeding?.()
  stopFeeding = null
}

// A hot reload replaces this module and the memory, so the listener goes with them.
import.meta.hot?.dispose(stopFeedingDiffMemory)
