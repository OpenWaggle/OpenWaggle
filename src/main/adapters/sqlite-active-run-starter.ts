import { runStarterOf } from '../domain/session-control/run-starter'

/** The active Run's caller columns, read from its stored intent. */
export interface ActiveRunStarterRow {
  readonly active_run_id: string | null
  readonly active_run_status: string | null
  readonly active_run_caller_id: string | null
  readonly active_run_author_caller_id: string | null
  readonly active_run_hive_wake: number | null
}

/** Who started the active Run (#667), so a parent sees the person is working with a Worker. */
export function activeRunStartedBy(row: ActiveRunStarterRow) {
  if (row.active_run_id === null || row.active_run_status === null) return {}
  return {
    activeRunStartedBy: runStarterOf({
      callerId: row.active_run_caller_id,
      authorCallerId: row.active_run_author_caller_id,
      hiveWake: row.active_run_hive_wake === 1,
    }),
  }
}
