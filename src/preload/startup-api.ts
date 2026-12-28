import { homeDirectoryFromRendererArguments } from '@shared/home-directory-argument'
import { windowRoleFromRendererArguments } from '@shared/window-role-argument'
import { invoke, on } from './electron-transport'

const homeDirectory = homeDirectoryFromRendererArguments(process.argv)
// Read once: a reload keeps the argument, and the page cannot change it (session-pop-out.md).
const windowRole = windowRoleFromRendererArguments(process.argv)

/**
 * The window's startup state and Retry (A-F2), the home directory main passed for display paths
 * and the window's role, kept beside api.ts for its line budget.
 */
export const startupApi = {
  getHomeDirectory: () => homeDirectory,
  getWindowRole: () => windowRole,
  getStartupStatus: invoke('app:get-startup-status'),
  retryStartup: invoke('app:retry-startup'),
  onStartupStatusChanged: on('app:startup-status-changed'),
  getSessionHostConnection: invoke('app:get-session-host-connection'),
  onSessionHostConnectionChanged: on('app:session-host-connection-changed'),
  getStaleSessionHost: invoke('app:get-stale-session-host'),
  onStaleSessionHostChanged: on('app:stale-session-host-changed'),
  restartSessionHost: invoke('app:restart-session-host'),
}
