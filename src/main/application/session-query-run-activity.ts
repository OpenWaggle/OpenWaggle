import type { SessionQueryResponse } from '@shared/types/session-query'
import { runActivityOf } from './agent-run/run-activity'

/** The `session_runs` states of a Run that has not settled. */
const UNSETTLED_RUN_STATUSES: ReadonlySet<string> = new Set(['starting', 'active', 'stopping'])

function liveActivityOf(runId: string, status: string) {
  return UNSETTLED_RUN_STATUSES.has(status) ? runActivityOf(runId) : undefined
}

/**
 * Adds an active Run's live progress to the query outcomes that name it (#667): each `turns`
 * entry this Host is running, and the active Run of `status` and `read`. A Run stores its nodes
 * only when it settles, so without this an active Run read as empty however long it had worked.
 * Settled Runs keep their stored values.
 */
export function withLiveRunActivity(response: SessionQueryResponse) {
  const outcome = response.outcome
  if ('error' in outcome) return response
  if (outcome.operation === 'turns' && 'turns' in outcome) {
    if (!outcome.turns.some((turn) => liveActivityOf(turn.runId, turn.status))) return response
    return {
      ...response,
      outcome: {
        ...outcome,
        turns: outcome.turns.map((turn) => {
          const activity = liveActivityOf(turn.runId, turn.status)
          return activity ? { ...turn, activity } : turn
        }),
      },
    }
  }
  if (outcome.operation === 'status' && 'queueRevision' in outcome) {
    const activity = outcome.activeRunId ? runActivityOf(outcome.activeRunId) : undefined
    return activity
      ? { ...response, outcome: { ...outcome, activeRunActivity: activity } }
      : response
  }
  if (outcome.operation === 'read' && 'runtime' in outcome) {
    const { runtime } = outcome
    const activity = runtime.activeRunId ? runActivityOf(runtime.activeRunId) : undefined
    if (!activity) return response
    return {
      ...response,
      outcome: { ...outcome, runtime: { ...runtime, activeRunActivity: activity } },
    }
  }
  return response
}
