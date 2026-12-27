import type { StaleSessionHostState } from './session-host-restart'

/** The stale Session Host banner and Restart Session Host (ADR 0109). */
export interface IpcSessionHostRestartInvokeChannelMap {
  /** Whether this computer's Session Host is stale, and how far a restart got. */
  'app:get-stale-session-host': {
    args: []
    return: StaleSessionHostState
  }
  /**
   * The Restart Session Host action: asks about active Runs first, and joins a restart already
   * under way. Settles when the restart ends; its outcome comes as `app:stale-session-host-changed`.
   */
  'app:restart-session-host': {
    args: []
    return: undefined
  }
}
