import { hotModuleLifetime } from '@/shared/lib/hot-module-lifetime'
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

/*
 * A hot update runs this module and the store again without disposing them, and the old listener
 * would keep the old memory alive (up to about 32 MiB) and keep forgetting into it.
 */
hotModuleLifetime(import.meta.hot?.data).addEventListener('abort', stopFeedingDiffMemory)
// A hot update that drops this module from the graph prunes it rather than running it again.
import.meta.hot?.prune(stopFeedingDiffMemory)
