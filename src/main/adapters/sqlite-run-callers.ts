import * as SqlClient from 'effect/sql/SqlClient'
import { matchBy } from '@openwaggle/ts-match'
import type { SessionRunStopper } from '@shared/types/session-run-activity'
import * as Effect from 'effect/Effect'
import {
  durableSessionRunId,
  type RunStopperCaller,
  runStarterOf,
  runStopperCallerOf,
} from '../domain/session-control/root-session-project-reach'

/** The Runs one statement reads, kept under SQLite's bound-parameter limit with room to spare. */
const RUN_PAGE = 200

function interruptedRunCallers(sql: SqlClient.SqlClient, sessionId: string, runIds: string[]) {
  return Effect.gen(function* () {
    const callers = new Map<string, string>()
    for (let start = 0; start < runIds.length; start += RUN_PAGE) {
      const rows = yield* sql<{ readonly id: string; readonly caller_id: string }>`
        SELECT id, interrupted_by_caller_id AS caller_id FROM session_runs
        WHERE session_id = ${sessionId} AND status = ${'interrupted'}
          AND interrupted_by_caller_id IS NOT NULL
          AND id IN ${sql.in(runIds.slice(start, start + RUN_PAGE))}
      `
      for (const row of rows) callers.set(row.id, row.caller_id)
    }
    return callers
  })
}

function namesOf(
  sql: SqlClient.SqlClient,
  sessionId: string,
  callers: readonly RunStopperCaller[],
) {
  return Effect.gen(function* () {
    const sessionIds = [
      ...new Set(
        callers.flatMap((caller) => (caller.kind === 'session-agent' ? [caller.sessionId] : [])),
      ),
    ]
    const profileIds = [
      ...new Set(
        callers.flatMap((caller) => (caller.kind === 'profile' ? [caller.profileId] : [])),
      ),
    ]
    const titles = new Map<string, string>()
    if (sessionIds.length > 0) {
      const rows = yield* sql<{ readonly id: string; readonly title: string }>`
        SELECT id, title FROM sessions WHERE id IN ${sql.in(sessionIds)}
      `
      for (const row of rows) titles.set(row.id, row.title)
    }
    const profiles = new Map<string, string>()
    if (profileIds.length > 0) {
      const rows = yield* sql<{ readonly id: string; readonly name: string }>`
        SELECT id, name FROM session_client_profiles WHERE id IN ${sql.in(profileIds)}
      `
      for (const row of rows) profiles.set(row.id, row.name)
    }
    const hiveRoots = yield* sql<{ readonly hive_root_session_id: string }>`
      SELECT hive_root_session_id FROM session_spawn_lineage WHERE child_session_id = ${sessionId}
    `
    return { titles, profiles, queenSessionId: hiveRoots[0]?.hive_root_session_id }
  })
}

function stopperOf(caller: RunStopperCaller, names: Effect.Success<ReturnType<typeof namesOf>>) {
  const stopper: SessionRunStopper = matchBy(caller, 'kind')
    .with('user', () => ({ kind: 'user' as const }))
    .with('app-update', () => ({ kind: 'app-update' as const }))
    .with('host-restart', () => ({ kind: 'host-restart' as const }))
    .with('session-agent', ({ sessionId }) => {
      if (sessionId === names.queenSessionId) return { kind: 'queen' as const }
      const title = names.titles.get(sessionId)
      return title === undefined
        ? { kind: 'session' as const }
        : { kind: 'session' as const, title }
    })
    .with('profile', ({ profileId }) => {
      const name = names.profiles.get(profileId)
      return name === undefined ? { kind: 'client' as const } : { kind: 'client' as const, name }
    })
    .with('mcp-client', () => ({ kind: 'client' as const }))
    .exhaustive()
  return stopper
}

/**
 * Who stopped each of a Session's interrupted Runs (#667), by Run id, for the transcript to name:
 * the person, the app's update, the Hive's Queen, another Session's agent by title, or a client.
 * Runs the Host stopped itself, and callers it cannot name, are left out.
 */
export function readRunStoppers(sessionId: string, runIds: readonly string[]) {
  return Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const durableIds = new Map(runIds.map((runId) => [runId, durableSessionRunId(runId)]))
    const callerIds = yield* interruptedRunCallers(sql, sessionId, [
      ...new Set(durableIds.values()),
    ])
    const stoppers = new Map<string, SessionRunStopper>()
    if (callerIds.size === 0) return stoppers
    const callers = new Map<string, RunStopperCaller>()
    for (const [runId, callerId] of callerIds) {
      const caller = runStopperCallerOf(callerId)
      if (caller) callers.set(runId, caller)
    }
    const names = yield* namesOf(sql, sessionId, [...callers.values()])
    for (const [runId, durableId] of durableIds) {
      const caller = callers.get(durableId)
      if (caller) stoppers.set(runId, stopperOf(caller, names))
    }
    return stoppers
  })
}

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
