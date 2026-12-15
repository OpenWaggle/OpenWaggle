import type { AgentTransportEvent } from '@shared/types/stream'
import { createRunToolRecord } from '../memory/run-tool-record'
import type { DurableAgentLoopEvent } from './agent-loop-events'
import { isDurableAgentLoopEvent } from './agent-loop-events'
import type { AgentRunInput } from './types'

/**
 * What watches one Run's events in the application layer: the transcript's durable agent-loop
 * events, and the record of the tools it used and the Worker results it received, which decides
 * whether a note save waits for the user (#622 decision 15). Every event and delivery the kernel
 * reports goes through here first.
 */
export function createAgentRunObservers(
  input: Pick<
    AgentRunInput,
    | 'sessionId'
    | 'hiveWake'
    | 'onEvent'
    | 'onOrchestrationUpdatesDelivered'
    | 'onPeerAgentReportsDelivered'
  >,
  durableAgentLoopEvents: DurableAgentLoopEvent[],
) {
  const toolRecord = createRunToolRecord({
    sessionId: String(input.sessionId),
    hiveWake: input.hiveWake === true,
  })
  const onEvent = (event: AgentTransportEvent) => {
    toolRecord.observe(event)
    if (isDurableAgentLoopEvent(event)) durableAgentLoopEvents.push(event)
    input.onEvent(event)
  }
  return {
    toolRecord,
    onEvent,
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
