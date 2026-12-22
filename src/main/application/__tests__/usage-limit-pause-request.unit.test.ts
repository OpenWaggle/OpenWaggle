import { decodeUnknownExactOrThrow } from '@shared/schema'
import { agentLoopInteractionSchema } from '@shared/schemas/agent-loop-interaction-request'
import { SessionId } from '@shared/types/brand'
import type { AgentLoopConfirmInteraction } from '@shared/types/agent-loop-interaction'
import { describe, expect, it } from 'vitest'
import { usageLimitNotice } from '@shared/utils/desktop-notification-copy'
import {
  isUsageLimitPauseLimit,
  providerLimitResetAt,
  usageLimitAnswerRefusal,
  usageLimitModelChoices,
} from '../usage-limit-pause-request'

const AT = Date.UTC(2026, 11, 18, 12, 0)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('the usage-limit pause rules (ADR 0092)', () => {
  it.each([
    ['usage-limit-reached', true],
    ['insufficient-credits', true],
    // Pi retries a rate limit; it never pauses the Run.
    ['rate-limited', false],
    ['api-key-invalid', false],
  ] as const)('pauses for %s: %s', (code, pauses) => {
    expect(isUsageLimitPauseLimit(code)).toBe(pauses)
  })

  it.each([
    ['You have hit your ChatGPT usage limit (plus plan). Try again in ~33 min.', 33 * MINUTE],
    [
      '429 Rate limit exceeded. Monthly Google AI Ultra allowance reached (resets in 3d 2h). Use a Gemini API key until then.',
      3 * DAY + 2 * HOUR,
    ],
    ['Usage limit reached. Please retry in 2 hours and 5 minutes.', 2 * HOUR + 5 * MINUTE],
    ['Your weekly limit for this plan is used up. It resets on Monday.', undefined],
    ['The ChatGPT user has reached their usage limit. Try again after it resets.', undefined],
  ])('reads the reset time in "%s"', (text, offset) => {
    expect(providerLimitResetAt(text, AT)).toBe(offset === undefined ? undefined : AT + offset)
  })

  it('offers the enabled, available models of allowed providers, never the limited one', () => {
    expect(
      usageLimitModelChoices({
        enabledModels: [
          'openai-codex/gpt-6',
          ' google/gemini ',
          'blocked/model',
          'google/offline',
          'anthropic/opus',
          'google/gemini',
          'not-a-reference',
        ],
        isAvailable: (modelRef) => modelRef !== 'google/offline',
        allowsProvider: (provider) => provider !== 'blocked',
        limitedProvider: 'openai-codex',
      }),
    ).toEqual(['google/gemini', 'anthropic/opus'])
  })

  it('words one notice for every Session the same limit paused', () => {
    expect(
      usageLimitNotice({
        limit: 'usage-limit-reached',
        providerName: 'OpenAI',
        waitingSessions: 3,
        now: AT,
      }).text,
    ).toBe('OpenAI limit reached: 3 Sessions waiting')
    const credits = usageLimitNotice({
      limit: 'insufficient-credits',
      providerName: 'Anthropic',
      resetsAt: AT + 30 * MINUTE,
      waitingSessions: 1,
      now: AT,
    })
    expect(credits.headline).toMatch(/^Anthropic credits ran out, resets \S+/)
    expect(credits.waiting).toBe('1 Session waiting')
  })

  it('decodes a paused Run’s request with and without thinking-level fields', () => {
    const base = {
      interactionId: 'interaction-1',
      sessionId: 'session-1',
      runId: 'run-1',
      source: 'pi-ui',
      createdAt: 1,
      respondents: 'person',
      kind: 'confirm',
      title: 'OpenAI limit reached',
      message: 'Pick another model to continue on, wait for the reset, or stop the Run.',
      purpose: 'user-input',
      usageLimit: {
        limit: 'usage-limit-reached',
        provider: 'openai-codex',
        providerName: 'OpenAI',
        model: 'openai-codex/gpt-6',
        choices: ['anthropic/opus'],
        resetsAt: AT,
        providerMessage: 'Try again in ~33 min.',
      },
    }
    expect(decodeUnknownExactOrThrow(agentLoopInteractionSchema, base)).toEqual(base)

    const withThinking = {
      ...base,
      usageLimit: {
        ...base.usageLimit,
        thinkingLevel: 'high',
        choiceThinkingLevels: { 'anthropic/opus': ['off', 'medium', 'high'] },
      },
    }
    expect(decodeUnknownExactOrThrow(agentLoopInteractionSchema, withThinking)).toEqual(
      withThinking,
    )
  })

  it('validates a Continue thinking level against choiceThinkingLevels when present (#689)', () => {
    const pause: AgentLoopConfirmInteraction = {
      interactionId: 'pause-1',
      sessionId: SessionId('session-1'),
      runId: 'run-1',
      kind: 'confirm',
      source: 'pi-ui',
      createdAt: AT,
      title: 'OpenAI limit reached',
      message: 'Pick a model',
      purpose: 'user-input',
      respondents: 'person',
      usageLimit: {
        limit: 'usage-limit-reached',
        provider: 'openai-codex',
        providerName: 'OpenAI',
        model: 'openai-codex/gpt-6',
        choices: ['anthropic/opus', 'google/flash'],
        thinkingLevel: 'high',
        choiceThinkingLevels: {
          'anthropic/opus': ['off', 'low', 'medium', 'high'],
          'google/flash': ['off'],
        },
      },
    }

    expect(
      usageLimitAnswerRefusal({
        interaction: pause,
        response: {
          kind: 'confirm',
          accepted: true,
          usageLimit: { choice: 'continue', model: 'anthropic/opus', thinkingLevel: 'high' },
        },
      }),
    ).toBeUndefined()
    expect(
      usageLimitAnswerRefusal({
        interaction: pause,
        response: {
          kind: 'confirm',
          accepted: true,
          usageLimit: { choice: 'continue', model: 'anthropic/opus' },
        },
      }),
    ).toBeUndefined()
    expect(
      usageLimitAnswerRefusal({
        interaction: pause,
        response: {
          kind: 'confirm',
          accepted: true,
          usageLimit: { choice: 'continue', model: 'anthropic/opus', thinkingLevel: 'max' },
        },
      }),
    ).toBe('The picked thinking level is not supported by the chosen model.')
    expect(
      usageLimitAnswerRefusal({
        interaction: pause,
        response: {
          kind: 'confirm',
          accepted: true,
          usageLimit: { choice: 'continue', model: 'google/flash', thinkingLevel: 'low' },
        },
      }),
    ).toBe('The picked thinking level is not supported by the chosen model.')
    expect(
      usageLimitAnswerRefusal({
        interaction: pause,
        response: {
          kind: 'confirm',
          accepted: true,
          usageLimit: { choice: 'continue', model: 'google/flash', thinkingLevel: 'off' },
        },
      }),
    ).toBeUndefined()
  })

  it('refuses a Continue thinking level when choiceThinkingLevels is absent or omits the model, while allowing omitted thinkingLevel (#689)', () => {
    const withoutMap: AgentLoopConfirmInteraction = {
      interactionId: 'pause-legacy',
      sessionId: SessionId('session-1'),
      runId: 'run-1',
      kind: 'confirm',
      source: 'pi-ui',
      createdAt: AT,
      title: 'OpenAI limit reached',
      message: 'Pick a model',
      purpose: 'user-input',
      respondents: 'person',
      usageLimit: {
        limit: 'usage-limit-reached',
        provider: 'openai-codex',
        providerName: 'OpenAI',
        model: 'openai-codex/gpt-6',
        choices: ['anthropic/opus'],
      },
    }
    const omittingModel: AgentLoopConfirmInteraction = {
      ...withoutMap,
      usageLimit: {
        limit: 'usage-limit-reached',
        provider: 'openai-codex',
        providerName: 'OpenAI',
        model: 'openai-codex/gpt-6',
        choices: ['anthropic/opus', 'google/flash'],
        choiceThinkingLevels: { 'google/flash': ['off'] },
      },
    }

    expect(
      usageLimitAnswerRefusal({
        interaction: withoutMap,
        response: {
          kind: 'confirm',
          accepted: true,
          usageLimit: { choice: 'continue', model: 'anthropic/opus', thinkingLevel: 'high' },
        },
      }),
    ).toBe('The picked thinking level is not supported by the chosen model.')
    expect(
      usageLimitAnswerRefusal({
        interaction: omittingModel,
        response: {
          kind: 'confirm',
          accepted: true,
          usageLimit: { choice: 'continue', model: 'anthropic/opus', thinkingLevel: 'medium' },
        },
      }),
    ).toBe('The picked thinking level is not supported by the chosen model.')
    expect(
      usageLimitAnswerRefusal({
        interaction: withoutMap,
        response: {
          kind: 'confirm',
          accepted: true,
          usageLimit: { choice: 'continue', model: 'anthropic/opus' },
        },
      }),
    ).toBeUndefined()
  })

  it('refuses a usage-limit choice sent to a request that is not a usage-limit pause', () => {
    const approval: AgentLoopConfirmInteraction = {
      interactionId: 'approval-1',
      sessionId: SessionId('session-1'),
      runId: 'run-1',
      kind: 'confirm',
      source: 'pi-ui',
      createdAt: AT,
      title: 'Run the command?',
      message: 'ls',
      purpose: 'authorization',
    }

    expect(
      usageLimitAnswerRefusal({
        interaction: approval,
        response: { kind: 'confirm', accepted: true, usageLimit: { choice: 'wait-for-reset' } },
      }),
    ).toBe('Only a usage-limit pause takes a usage-limit choice.')
    expect(
      usageLimitAnswerRefusal({
        interaction: approval,
        response: { kind: 'confirm', accepted: true },
      }),
    ).toBeUndefined()
  })
})
