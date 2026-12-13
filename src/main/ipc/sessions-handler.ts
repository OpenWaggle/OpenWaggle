import { registerSessionCatalogHandlers } from './session-catalog-handler'
import { sessionPopOutRemovalHooks } from './session-removal-pop-out-hooks'
import { hostHandle } from './typed-ipc'

export function registerSessionsHandlers() {
  registerSessionCatalogHandlers()
  hostHandle('sessions:list-archived-branches')
  hostHandle('sessions:query-archived-items')
  hostHandle('sessions:list-archived-item-refs')
  hostHandle('sessions:set-archived-items', sessionPopOutRemovalHooks.setArchivedItems)
  hostHandle('sessions:delete-archived-sessions', sessionPopOutRemovalHooks.deleteArchivedSessions)
  hostHandle('sessions:get-tree')
  hostHandle('sessions:get-workspace')
  hostHandle('sessions:search-tree')
  hostHandle('sessions:navigate-tree')
  hostHandle('sessions:rename-branch')
  hostHandle('sessions:archive-branch')
  hostHandle('sessions:restore-branch')
  hostHandle('sessions:update-tree-ui-state')
}
