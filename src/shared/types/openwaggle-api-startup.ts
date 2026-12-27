import type { WindowRoleArgument } from '@shared/window-role-argument'
import type { IpcEventMethod, IpcInvokeMethod } from './ipc-api-methods'

/** The GUI's startup state, and what main passes the preload when it creates the window. */
export interface OpenWaggleStartupApi {
  /** The user's home directory, for display paths only (`~`); null when main passed none. */
  getHomeDirectory(): string | null
  /** What this window is for, from the renderer argument main passed; never from the URL. */
  getWindowRole(): WindowRoleArgument
  getStartupStatus: IpcInvokeMethod<'app:get-startup-status'>
  retryStartup: IpcInvokeMethod<'app:retry-startup'>
  onStartupStatusChanged: IpcEventMethod<'app:startup-status-changed'>
  /** Whether the window reaches its Session Host after startup, for the unreachable banner. */
  getSessionHostConnection: IpcInvokeMethod<'app:get-session-host-connection'>
  onSessionHostConnectionChanged: IpcEventMethod<'app:session-host-connection-changed'>
  /** Whether this computer's Session Host is stale, for its banner and Restart Session Host. */
  getStaleSessionHost: IpcInvokeMethod<'app:get-stale-session-host'>
  onStaleSessionHostChanged: IpcEventMethod<'app:stale-session-host-changed'>
  restartSessionHost: IpcInvokeMethod<'app:restart-session-host'>
}
