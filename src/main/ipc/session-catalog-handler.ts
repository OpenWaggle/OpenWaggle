import { hostHandle } from './typed-ipc'

export function registerSessionCatalogHandlers() {
  hostHandle('sessions:list-by-ids')
  hostHandle('sessions:list-page')
  hostHandle('sessions:list-projects')
  hostHandle('sessions:project-use')
  hostHandle('sessions:list-hive-page')
  hostHandle('sessions:list-hive-tree-page')
  hostHandle('sessions:list-pending-reports')
  hostHandle('sessions:wake-for-pending-reports')
  hostHandle('sessions:claim-kept-worktree-notices')
  hostHandle('sessions:acknowledge-kept-worktree-notices')
  hostHandle('sessions:note-change-state')
  hostHandle('sessions:revert-note-change')
}
