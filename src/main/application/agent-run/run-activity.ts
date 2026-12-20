import type { SessionRunActivity } from '@shared/types/session-run-activity'
import type { AgentTransportEvent } from '@shared/types/stream'
import { durableSessionRunId } from '../../domain/session-control/root-session-project-reach'

interface RunningTool {
  readonly name: string
  readonly startedAt: number
}

interface TrackedRunActivity {
  lastActivityAt: number
  assistantMessages: number
  toolCalls: number
  readonly runningTools: Map<string, RunningTool>
}

/**
 * The live progress of each Run this Host process runs, by Run id (#667). A Run stores its nodes
 * only when it settles, so `turns` and `status` read this for an active Run instead. It lives in
 * memory only: a Run starts at zero here, and its entry goes when it settles.
 */
const activityByRunId = new Map<string, TrackedRunActivity>()

function observe(activity: TrackedRunActivity, event: AgentTransportEvent, now: number) {
  activity.lastActivityAt = now
  if (event.type === 'message_end' && event.role === 'assistant') {
    activity.assistantMessages += 1
    return
  }
  // A tool's nested calls belong to it and are not progress of their own.
  if (event.type === 'tool_execution_start' && event.parentToolCallId === undefined) {
    activity.runningTools.set(event.toolCallId, { name: event.toolName, startedAt: now })
    return
  }
  if (event.type === 'tool_execution_end' && activity.runningTools.delete(event.toolCallId)) {
    activity.toolCalls += 1
  }
}

/**
 * Starts recording one Run's activity. The run observers feed it every event the Run reports;
 * `dispose` drops it when the Run settles. A requested Waggle records under the classic Run it
 * continues, whose `session_runs` row `turns` and `status` read.
 */
export function trackRunActivity(trackedRunId: string, clock: () => number = Date.now) {
  const runId = durableSessionRunId(trackedRunId)
  const activity: TrackedRunActivity = {
    lastActivityAt: clock(),
    assistantMessages: 0,
    toolCalls: 0,
    runningTools: new Map(),
  }
  activityByRunId.set(runId, activity)
  return {
    observe: (event: AgentTransportEvent) => observe(activity, event, clock()),
    dispose: () => {
      // A Run id is tracked once; a later tracker for the same id is not this one's to drop.
      if (activityByRunId.get(runId) === activity) activityByRunId.delete(runId)
    },
  }
}

/** A Run's live progress, or undefined when this Host process is not running it. */
export function runActivityOf(runId: string) {
  const activity = activityByRunId.get(runId)
  if (!activity) return undefined
  let runningTool: RunningTool | undefined
  for (const tool of activity.runningTools.values()) runningTool = tool
  const snapshot: SessionRunActivity = {
    lastActivityAt: activity.lastActivityAt,
    assistantMessages: activity.assistantMessages,
    toolCalls: activity.toolCalls,
    ...(runningTool ? { runningTool } : {}),
  }
  return snapshot
}
