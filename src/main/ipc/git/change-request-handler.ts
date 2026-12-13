import * as Effect from 'effect/Effect'
import { hostHandle } from '../typed-ipc'
import { broadcastGitWorkingTreeChangedOnSuccess } from './working-tree-change-broadcast'

/** Change requests are planned, listed and adopted by the Session Host (ADR 0079). */
export function registerGitChangeRequestHandlers() {
  hostHandle('git:change-request:preflight')
  hostHandle('git:change-request:list')
  hostHandle('git:change-request:checkout', {
    // A checkout moved this tree's HEAD, like a branch checkout; a fetch changed no tree.
    afterRemote: (result, repositoryPath, _reference, adoption) =>
      Effect.sync(() => {
        if (adoption === 'checkout') broadcastGitWorkingTreeChangedOnSuccess(result, repositoryPath)
      }),
  })
}
