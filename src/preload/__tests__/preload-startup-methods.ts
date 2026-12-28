import { PRELOAD_SCHEDULED_TASKS_METHODS } from './preload-scheduled-tasks-methods'

/**
 * Scheduled tasks, Background start, the window's startup state (A-F2), its Host connection and
 * Restart Session Host (ADR 0110).
 */
export const PRELOAD_APP_LIFECYCLE_METHODS = [
  ...PRELOAD_SCHEDULED_TASKS_METHODS,
  'getHomeDirectory',
  'getWindowRole',
  'getStartupStatus',
  'retryStartup',
  'onStartupStatusChanged',
  'getSessionHostConnection',
  'onSessionHostConnectionChanged',
  'getStaleSessionHost',
  'onStaleSessionHostChanged',
  'restartSessionHost',
] as const
