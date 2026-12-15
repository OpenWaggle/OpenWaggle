import type { JsonValue } from '@shared/types/json'
import type { AgentTransportEvent } from '@shared/types/stream'
import { describe, expect, it } from 'vitest'
import { createRunToolRecord } from '../run-tool-record'

function toolStart(toolName: string, args: JsonValue) {
  const event: AgentTransportEvent = {
    type: 'tool_execution_start',
    toolCallId: `call-${toolName}`,
    toolName,
    args,
    timestamp: 1,
  }
  return event
}

function toolEnd(toolName: string, args: JsonValue, result: JsonValue, isError = false) {
  const event: AgentTransportEvent = {
    type: 'tool_execution_end',
    toolCallId: `call-${toolName}`,
    toolName,
    args,
    result,
    isError,
    timestamp: 2,
  }
  return event
}

const QUOTING_SEARCH = {
  details: {
    sessions: [
      {
        sessionId: 'earlier-chat',
        discoveryEvidence: {
          snippet: 'We booked the Lisbon flight.',
          transcriptMatch: { nodeId: 'n-1', createdOrder: 1 },
        },
      },
    ],
  },
}

describe('the record of what a Run used (#622 decision 15)', () => {
  it('starts empty and keeps the first outside content', () => {
    const record = createRunToolRecord({ sessionId: 'chat-1', hiveWake: false })
    expect(record.outsideContent()).toBeNull()
    record.observe(toolStart('read', { path: 'a.md' }))
    expect(record.outsideContent()).toBeNull()
    record.observe(toolStart('fetch_content', { url: 'https://example.com' }))
    record.observe(toolStart('web_search', { query: 'x' }))
    expect(record.outsideContent()).toEqual({ kind: 'web-page', toolName: 'fetch_content' })
  })

  it('counts a hive search by its result, not its start', () => {
    const record = createRunToolRecord({ sessionId: 'chat-1', hiveWake: false })
    const args = { action: 'search', query: 'Lisbon' }
    record.observe(toolStart('hive', args))
    expect(record.outsideContent()).toBeNull()
    record.observe(toolEnd('hive', args, QUOTING_SEARCH, true))
    expect(record.outsideContent()).toBeNull()
    record.observe(toolEnd('hive', args, QUOTING_SEARCH))
    expect(record.outsideContent()).toEqual({ kind: 'session-transcript', toolName: 'hive' })
  })

  it('counts delivered Worker results and a hive wake Run', () => {
    const delivered = createRunToolRecord({ sessionId: 'chat-1', hiveWake: false })
    delivered.resultsDelivered([])
    expect(delivered.outsideContent()).toBeNull()
    delivered.resultsDelivered(['report-1'])
    expect(delivered.outsideContent()).toEqual({ kind: 'worker-result' })
    expect(createRunToolRecord({ sessionId: 'chat-1', hiveWake: true }).outsideContent()).toEqual({
      kind: 'worker-result',
    })
  })
})
