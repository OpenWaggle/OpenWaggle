import type { AgentTransportEvent } from '@shared/types/stream'
import { createRunToolRecord } from '../memory/run-tool-record'
import type { DurableAgentLoopEvent } from './agent-loop-events'
import { isDurableAgentLoopEvent } from './agent-loop-events'
import { trackRunActivity } from './run-activity'
import type { AgentRunInput } from './types'

/**
 * What watches one Run's events in the application layer: the transcript's durable agent-loop
 * events, and the record of the tools it used and the Worker results it received, which decides
 * whether a note save waits for the user (#622 decision 15), and the Run's live progress that
 * `turns` and `status` report while it is active (#667). Every event and delivery the kernel
 * reports goes through here first; `dispose` once the Run has settled.
 */
export function createAgentRunObservers(
  input: Pick<
    AgentRunInput,
    | 'sessionId'
    | 'runId'
    | 'hiveWake'
    | 'changeRequestWatch'
    | 'visualizationCheck'
    | 'onEvent'
    | 'onOrchestrationUpdatesDelivered'
    | 'onPeerAgentReportsDelivered'
  >,
  durableAgentLoopEvents: DurableAgentLoopEvent[],
) {
  const toolRecord = createRunToolRecord({
    sessionId: String(input.sessionId),
    hiveWake: input.hiveWake === true,
    changeRequestWatchWake: input.changeRequestWatch !== undefined,
    visualizationCheckWake: input.visualizationCheck !== undefined,
  })
  const activity = trackRunActivity(input.runId)
  const onEvent = (event: AgentTransportEvent) => {
    activity.observe(event)
    toolRecord.observe(event)
    if (isDurableAgentLoopEvent(event)) durableAgentLoopEvents.push(event)
    input.onEvent(event)
  }
  return {
    toolRecord,
    onEvent,
    dispose: activity.dispose,
    onOrchestrationUpdatesDelivered: (updateIds: readonly string[]) => {
      toolRecord.resultsDelivered(updateIds)
      input.onOrchestrationUpdatesDelivered?.(updateIds)
    },
    onPeerAgentReportsDelivered: (reportIds: readonly string[]) => {
      toolRecord.resultsDelivered(reportIds)
      input.onPeerAgentReportsDelivered?.(reportIds)
    },
  }
}
