import { PRELOAD_SCHEDULED_TASKS_METHODS } from './preload-scheduled-tasks-methods'

/** Scheduled tasks, Background start, the window's startup state (A-F2) and its Host connection. */
export const PRELOAD_APP_LIFECYCLE_METHODS = [
  ...PRELOAD_SCHEDULED_TASKS_METHODS,
  'getHomeDirectory',
  'getWindowRole',
  'getStartupStatus',
  'retryStartup',
  'onStartupStatusChanged',
  'getSessionHostConnection',
  'onSessionHostConnectionChanged',
] as const
