import { createRunToolRecord } from '../../memory/run-tool-record'
import type { AgentRunMemoryContext } from '../preflight'

/** A preflight's Run context for a test that runs no tools and records no events. */
export function quietRunMemoryContext() {
  const context: AgentRunMemoryContext = {
    toolRecord: createRunToolRecord({
      sessionId: 'session-1',
      hiveWake: false,
      changeRequestWatchWake: false,
      visualizationCheckWake: false,
    }),
    onEvent: () => {},
  }
  return context
}
