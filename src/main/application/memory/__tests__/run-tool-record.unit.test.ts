import type { AgentLoopConfirmInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import type { JsonValue } from '@shared/types/json'
import type { AgentTransportEvent } from '@shared/types/stream'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearAgentLoopInteractionBrokerForTests,
  submitAgentLoopInteractionResponse,
} from '../../agent-loop-interaction-broker'
import { createAgentRunObservers } from '../../agent-run/run-observers'
import { createNoteMutationApproval } from '../note-mutation-approval'
import { createRunToolRecord } from '../run-tool-record'

afterEach(() => {
  clearAgentLoopInteractionBrokerForTests()
})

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
    const record = createRunToolRecord({
      sessionId: 'chat-1',
      hiveWake: false,
      changeRequestWatchWake: false,
      visualizationCheckWake: false,
    })
    expect(record.outsideContent()).toBeNull()
    record.observe(toolStart('read', { path: 'a.md' }))
    expect(record.outsideContent()).toBeNull()
    record.observe(toolStart('fetch_content', { url: 'https://example.com' }))
    record.observe(toolStart('web_search', { query: 'x' }))
    expect(record.outsideContent()).toEqual({ kind: 'web-page', toolName: 'fetch_content' })
  })

  it('counts a hive search by its result, not its start', () => {
    const record = createRunToolRecord({
      sessionId: 'chat-1',
      hiveWake: false,
      changeRequestWatchWake: false,
      visualizationCheckWake: false,
    })
    const args = { action: 'search', query: 'Lisbon' }
    record.observe(toolStart('hive', args))
    expect(record.outsideContent()).toBeNull()
    record.observe(toolEnd('hive', args, QUOTING_SEARCH, true))
    expect(record.outsideContent()).toBeNull()
    record.observe(toolEnd('hive', args, QUOTING_SEARCH))
    expect(record.outsideContent()).toEqual({ kind: 'session-transcript', toolName: 'hive' })
  })

  it('counts delivered Worker results and a hive wake Run', () => {
    const delivered = createRunToolRecord({
      sessionId: 'chat-1',
      hiveWake: false,
      changeRequestWatchWake: false,
      visualizationCheckWake: false,
    })
    delivered.resultsDelivered([])
    expect(delivered.outsideContent()).toBeNull()
    delivered.resultsDelivered(['report-1'])
    expect(delivered.outsideContent()).toEqual({ kind: 'worker-result' })
    expect(
      createRunToolRecord({
        sessionId: 'chat-1',
        hiveWake: true,
        changeRequestWatchWake: false,
        visualizationCheckWake: false,
      }).outsideContent(),
    ).toEqual({ kind: 'worker-result' })
  })

  // Regression: a wake's message quotes strangers' comments and CI logs, yet the Run's first
  // save_note went ahead without asking.
  it.each([
    ['a Change request watch woke asks before its first save', true, { kind: 'source-control' }],
    ['the person started saves its first note without asking', false, null],
  ] as const)('a Run %s', async (_label, watchWake, outside) => {
    const sessionId = SessionId('project-1')
    const cards: AgentLoopConfirmInteraction[] = []
    const observers = createAgentRunObservers(
      {
        sessionId,
        runId: 'run-1',
        ...(watchWake
          ? {
              changeRequestWatch: {
                url: 'https://github.com/acme/app/pull/7',
                number: 7,
                title: 'Fix',
              },
            }
          : {}),
        onEvent: (event) => {
          if (event.type !== 'agent_interaction_request') return
          if (event.interaction.kind === 'confirm') cards.push(event.interaction)
        },
      },
      [],
    )
    const approval = createNoteMutationApproval({
      sessionId,
      runId: 'run-1',
      outsideContent: observers.toolRecord.outsideContent,
      askEverySave: false,
      onEvent: observers.onEvent,
      signal: new AbortController().signal,
    })

    const decided = approval.decide({ kind: 'save', text: 'Merges with squash.' })
    for (const card of cards) {
      submitAgentLoopInteractionResponse(
        {
          sessionId,
          runId: 'run-1',
          interactionId: card.interactionId,
          kind: 'confirm',
          response: { kind: 'confirm', accepted: true },
        },
        { respondent: 'person' },
      )
    }

    expect(observers.toolRecord.outsideContent()).toEqual(outside)
    expect(cards.map((card) => card.note?.reason)).toEqual(
      watchWake ? ['This turn read from source control, so a save needs your OK.'] : [],
    )
    await expect(decided).resolves.toEqual(watchWake ? { kind: 'approved' } : { kind: 'go-ahead' })
    observers.dispose()
  })

  // Regression: a Visualization check fix Run's prompt quotes untrusted errors and URLs from
  // rendered pages, so save_note must require user approval from the start of the Run.
  it('taints outsideContent and asks before saving a note on a visualizationCheck fix Run', async () => {
    const sessionId = SessionId('project-viz')
    const cards: AgentLoopConfirmInteraction[] = []
    const observers = createAgentRunObservers(
      {
        sessionId,
        runId: 'run-viz-fix',
        visualizationCheck: {
          sources: [{ sourcePath: '/work/chart.html', title: 'Chart' }],
        },
        onEvent: (event) => {
          if (event.type !== 'agent_interaction_request') return
          if (event.interaction.kind === 'confirm') cards.push(event.interaction)
        },
      },
      [],
    )
    const approval = createNoteMutationApproval({
      sessionId,
      runId: 'run-viz-fix',
      outsideContent: observers.toolRecord.outsideContent,
      askEverySave: false,
      onEvent: observers.onEvent,
      signal: new AbortController().signal,
    })

    const decided = approval.decide({ kind: 'save', text: 'Remember this.' })
    for (const card of cards) {
      submitAgentLoopInteractionResponse(
        {
          sessionId,
          runId: 'run-viz-fix',
          interactionId: card.interactionId,
          kind: 'confirm',
          response: { kind: 'confirm', accepted: true },
        },
        { respondent: 'person' },
      )
    }

    expect(observers.toolRecord.outsideContent()).toEqual({ kind: 'visualization-check' })
    expect(cards.map((card) => card.note?.reason)).toEqual([
      'This turn checked a visualization, so a save needs your OK.',
    ])
    await expect(decided).resolves.toEqual({ kind: 'approved' })
    observers.dispose()
  })
})
