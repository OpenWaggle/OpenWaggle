import type { AgentLoopInteraction } from '@shared/types/agent-loop-interaction'
import { SessionId } from '@shared/types/brand'
import { describe, expect, it } from 'vitest'
import {
  continueOnModel,
  isUsageLimitPauseRequest,
  pausesOnSameLimit,
  STOP_PAUSED_RUN,
  type UsageLimitPauseRequest,
  usageLimitPauseOutcome,
  WAIT_FOR_RESET,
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

describe('the usage-limit pause rows (ADR 0091)', () => {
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
    expect(usageLimitPauseOutcome(request, WAIT_FOR_RESET)?.label).toBe('Waited for the reset')
    expect(usageLimitPauseOutcome(request, STOP_PAUSED_RUN)?.label).toBe('Stopped')
  })
})
