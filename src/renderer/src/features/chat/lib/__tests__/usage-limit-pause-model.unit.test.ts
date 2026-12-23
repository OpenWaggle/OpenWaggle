import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import {
  continueOnModel,
  pausesOnSameLimit,
  STOP_PAUSED_RUN,
  WAIT_FOR_RESET,
} from '../usage-limit-pause-answers'
import {
  isUsageLimitPauseRequest,
  type UsageLimitPauseRequest,
  usageLimitPauseOutcome,
  waitsOnUsageLimitPause,
} from '../usage-limit-pause-model'

function pause(sessionId: string, provider: string, createdAt: number) {
  return {
    interactionId: `pause-${sessionId}`,
    sessionId: SessionId(sessionId),
    runId: `run-${sessionId}`,
    kind: 'confirm',
    source: 'pi-ui',
    createdAt,
    title: 'Limit reached',
    message: 'Pick a model',
    purpose: 'user-input',
    respondents: 'person',
    usageLimit: {
      limit: 'usage-limit-reached',
      provider,
      providerName: provider,
      model: `${provider}/m`,
      choices: [],
    },
  } satisfies UsageLimitPauseRequest
}

const sessions = (...interactions: AgentLoopInteraction[]) =>
  new Map(
    interactions.map((interaction) => [interaction.sessionId, { interactions: [interaction] }]),
  )

describe('the usage-limit pause rows (ADR 0092)', () => {
  it('puts the Session on screen first, then the same provider’s pauses in the order they came', () => {
    const current = pause('current', 'openai', 30)
    const rows = pausesOnSameLimit({
      current,
      interactionsBySession: sessions(
        pause('later', 'openai', 20),
        pause('other-provider', 'anthropic', 5),
        current,
        pause('earlier', 'openai', 10),
      ),
    })
    expect(rows.map((row) => row.sessionId)).toEqual(['current', 'earlier', 'later'])
  })

  it('recognises only a confirmation that carries a usage limit', () => {
    const { usageLimit: _usageLimit, ...plain } = pause('a', 'openai', 1)
    expect(isUsageLimitPauseRequest(pause('a', 'openai', 1))).toBe(true)
    expect(isUsageLimitPauseRequest(plain)).toBe(false)
  })

  it('names the person’s decision in the settled row', () => {
    const request = pause('a', 'openai', 1)
    expect(usageLimitPauseOutcome(request, continueOnModel('anthropic/opus'))).toEqual({
      accepted: true,
      label: 'Continued on anthropic/opus',
    })
    expect(
      usageLimitPauseOutcome(request, continueOnModel('anthropic/claude-opus-5-5', 'medium')),
    ).toEqual({
      accepted: true,
      label: 'Continued on anthropic/claude-opus-5-5 · medium',
    })
    expect(usageLimitPauseOutcome(request, WAIT_FOR_RESET)?.label).toBe('Waited for the reset')
    expect(usageLimitPauseOutcome(request, STOP_PAUSED_RUN)?.label).toBe('Stopped')
  })

  it('keeps the status row quiet only while a pause waits unanswered', () => {
    const request = pause('a', 'openai', 1)
    const asked = { type: 'agent_interaction_request', interaction: request, timestamp: 1 } as const
    const answered = {
      type: 'agent_interaction_resolved',
      runId: request.runId,
      interactionId: request.interactionId,
      kind: 'confirm',
      status: 'resolved',
      timestamp: 2,
    } as const
    expect(waitsOnUsageLimitPause([asked])).toBe(true)
    expect(waitsOnUsageLimitPause([asked, answered])).toBe(false)
    expect(waitsOnUsageLimitPause([])).toBe(false)
  })
})
