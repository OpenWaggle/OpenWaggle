import { useEffect } from 'react'
import { api } from '@/shared/lib/ipc'
import { forgetDiffsOfTree } from './diff-panel-diffs-state'

/**
 * Forget the diff panel's remembered diffs of a tree the app changed (#547). Main broadcasts
 * `git:working-tree-changed` after every mutation it runs, for any window. The workspace shell
 * mounts this for the app's life, so a change made while the panel is closed still reaches the
 * memory before the panel opens again.
 */
export function useRememberedDiffInvalidation() {
  useEffect(
    () => api.onGitWorkingTreeChanged(({ workingPath }) => forgetDiffsOfTree(workingPath)),
    [],
  )
}
