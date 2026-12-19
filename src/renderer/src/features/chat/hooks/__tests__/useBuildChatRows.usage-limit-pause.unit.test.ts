import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import type { AgentInteractionEvent } from '../../lib/types-chat-row'
import { buildChatRows, createUserMessage } from './useBuildChatRows.test-utils'

const PAUSE = {
  type: 'agent_interaction_request',
  timestamp: 2,
  interaction: {
    interactionId: 'pause-1',
    sessionId: SessionId('session-a'),
    runId: 'run-1',
    kind: 'confirm',
    source: 'pi-ui',
    createdAt: 2,
    title: 'OpenAI limit reached',
    message: 'Pick a model',
    purpose: 'user-input',
    respondents: 'person',
    usageLimit: {
      limit: 'usage-limit-reached',
      provider: 'openai',
      providerName: 'OpenAI',
      model: 'openai/gpt-6',
      choices: [],
    },
  },
} as const satisfies AgentInteractionEvent

const ANSWERED = {
  type: 'agent_interaction_resolved',
  timestamp: 3,
  runId: 'run-1',
  interactionId: 'pause-1',
  kind: 'confirm',
  status: 'resolved',
} as const satisfies AgentInteractionEvent

function phaseLabels(interactionEvents: readonly AgentInteractionEvent[]) {
  return buildChatRows({
    messages: [createUserMessage('user-1', 'Build it')],
    interactionEvents,
    isLoading: true,
    error: undefined,
    lastUserMessage: 'Build it',
    dismissedError: null,
    sessionId: 'session-a',
    waggleMetadataLookup: {},
    phase: { current: null, completed: [], totalElapsedMs: 400 },
  }).flatMap((row) => (row.type === 'phase-indicator' ? [row.label] : []))
}

// ADR 0092: the docked card says why the Run waits; no "Thinking for 0s" under it.
describe('buildChatRows while a usage limit pauses the Run', () => {
  it('shows no Thinking row until the person answers', () => {
    expect(phaseLabels([PAUSE])).toEqual([])
    expect(phaseLabels([PAUSE, ANSWERED])).toEqual(['Thinking'])
    expect(phaseLabels([])).toEqual(['Thinking'])
  })
})
