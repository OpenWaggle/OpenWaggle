import * as Effect from 'effect/Effect'
import { hostHandle } from '../typed-ipc'
import { broadcastGitWorkingTreeChanged } from './working-tree-change-broadcast'

function changedTree(result: unknown) {
  if (typeof result !== 'object' || result === null) return false
  return (
    ('ok' in result && result.ok === true) ||
    ('treeChanged' in result && result.treeChanged === true)
  )
}

/**
 * The Session Host commits under the repository's mutation lock (ADR 0079). A commit, or one that
 * failed after staging or after a hook rewrote files, changed the tree, so every window re-reads it.
 */
export function registerGitCommitHandlers() {
  hostHandle('git:commit', {
    afterRemote: (result, workingPath) =>
      Effect.sync(() => {
        if (changedTree(result)) broadcastGitWorkingTreeChanged(workingPath)
      }),
  })
}
