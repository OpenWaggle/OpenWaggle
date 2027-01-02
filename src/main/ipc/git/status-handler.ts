import { hostHandle } from '../typed-ipc'
import { rememberGitStatusPath } from './working-tree-change-broadcast'

/** Git status and diffs come from the Session Host, which holds the status cache (ADR 0079). */
export function registerGitStatusHandlers() {
  hostHandle('git:status', {
    prepareRemoteArgs: (_event, workingPath) => {
      rememberGitStatusPath(workingPath)
      return [workingPath]
    },
  })
  hostHandle('git:diff')
  hostHandle('git:branch-diff')
  hostHandle('git:all-diff')
}
