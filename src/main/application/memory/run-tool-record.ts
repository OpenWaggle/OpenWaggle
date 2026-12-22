/**
 * The record of what one Run used (#622 decision 15, ADR 0088), built from the events every Agent
 * harness already reports: a tool's start, codemode's child calls and parallel calls included, the
 * end of a `hive search` whose result quotes another Session, and the delivery of Worker results
 * and reports to the Run. A harness adapter only has to report when each tool starts and ends; the
 * classification lives in the domain. The record covers this Run only:
 * outside text read in an earlier Run stays in the conversation, and the save marker with Undo is
 * the guard left for that.
 */
import type { AgentTransportEvent } from '@shared/types/stream'
import {
  classifyToolCall,
  classifyToolResult,
  type OutsideContent,
} from '../../domain/memory/outside-content'

export interface RunToolRecord {
  /** Every event of the Run; only a tool's start and a successful end count. */
  readonly observe: (event: AgentTransportEvent) => void
  /** Worker results or reports from another Session reached the agent in this Run. */
  readonly resultsDelivered: (ids: readonly string[]) => void
  /**
   * Notes from an extension's Memory provider reached the Run, in its opening or a `search_notes`
   * result (ADR 0097): their text is not the user's own, so a save then waits like after a web page.
   */
  readonly providerNotesRead: () => void
  /** The first outside content the Run read, or null while it has read none. */
  readonly outsideContent: () => OutsideContent | null
}

const WORKER_RESULT: OutsideContent = { kind: 'worker-result' }
const PROVIDER_NOTES: OutsideContent = { kind: 'memory-provider' }

function observedContent(event: AgentTransportEvent, ownSessionId: string) {
  if (event.type === 'tool_execution_start') {
    return classifyToolCall({ toolName: event.toolName, args: event.args, ownSessionId })
  }
  if (event.type === 'tool_execution_end' && !event.isError) {
    return classifyToolResult({
      toolName: event.toolName,
      args: event.args,
      result: event.result,
      ownSessionId,
    })
  }
  return null
}

export function createRunToolRecord(input: {
  /** The Run's Session: reading its own transcript is not outside. */
  readonly sessionId: string
  /** The Host started the Run because Worker results arrived; its prompt carries them. */
  readonly hiveWake: boolean
}) {
  let first: OutsideContent | null = input.hiveWake ? WORKER_RESULT : null
  const record: RunToolRecord = {
    observe: (event) => {
      if (first !== null) return
      first = observedContent(event, input.sessionId)
    },
    resultsDelivered: (ids) => {
      if (first === null && ids.length > 0) first = WORKER_RESULT
    },
    providerNotesRead: () => {
      first ??= PROVIDER_NOTES
    },
    outsideContent: () => first,
  }
  return record
}
