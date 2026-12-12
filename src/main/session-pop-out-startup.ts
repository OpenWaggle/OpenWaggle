import { appPaths } from './desktop-shell/app-paths'
import { registerSessionPopOutHandlers } from './ipc/session-pop-out-handler'
import { createSessionPopOutController } from './session-pop-out'
import { installSessionPopOutAccess } from './session-pop-out-access'
import {
  createPopOutPlacementMemory,
  popOutPlacementFile,
} from './session-pop-out-placement-memory'
import type { SessionPopOutDependencies } from './session-pop-out-window'

/**
 * Builds the Session pop-out's controller once, with the IPC handlers: its channels, notification
 * clicks, the archive and delete actions and a failed quit all reach this one controller
 * (`session-pop-out-access.ts`). Loaded with the IPC handlers, not at startup.
 */
export function startSessionPopOut(dependencies: Omit<SessionPopOutDependencies, 'placement'>) {
  const controller = createSessionPopOutController({
    ...dependencies,
    placement: createPopOutPlacementMemory(popOutPlacementFile(appPaths.userData())),
  })
  registerSessionPopOutHandlers(controller)
  installSessionPopOutAccess(controller)
  return controller
}
