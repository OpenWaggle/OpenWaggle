import { hostHandle } from '../typed-ipc'
import { registerRepositoryPublishHandler } from './repository-publish-handler'

/** Settings, the Session Summary and the inspector read and change source control in the Host. */
export function registerSourceControlHandlers() {
  hostHandle('source-control:hosts')
  hostHandle('source-control:open-destination')
  hostHandle('source-control:refresh-status')
  hostHandle('source-control:configure')
  hostHandle('source-control:save-host-token')
  hostHandle('source-control:remove-host-token')
  registerRepositoryPublishHandler()
}
