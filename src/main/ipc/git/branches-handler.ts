import * as Effect from 'effect/Effect'
import { hostHandle } from '../typed-ipc'
import { broadcastGitWorkingTreeChangedOnSuccess } from './working-tree-change-broadcast'

/**
 * Branches are listed, checked out and created by the Session Host (ADR 0079). A checkout or
 * branch creation moves the working tree's HEAD, so every window watching that tree re-reads it.
 */
export function registerGitBranchHandlers() {
  hostHandle('git:branches:list')
  hostHandle('git:branches:validate-name')
  hostHandle('git:branches:checkout', {
    afterRemote: (result, workingPath) =>
      Effect.sync(() => broadcastGitWorkingTreeChangedOnSuccess(result, workingPath)),
  })
  hostHandle('git:branches:create', {
    afterRemote: (result, workingPath) =>
      Effect.sync(() => broadcastGitWorkingTreeChangedOnSuccess(result, workingPath)),
  })
}
