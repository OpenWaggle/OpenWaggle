import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { hiveNextActor, hivePendingRequestOf } from '@shared/domain/hive-next-actor'
import type {
  AgentLoopConfirmInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import type { AgentTransportEvent } from '@shared/types/stream'
import { fromPartial } from '@total-typescript/shoehorn'
import { Effect, Layer } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderCapabilities } from '../../ports/provider-service'
import { ProviderService } from '../../ports/provider-service'
import type { SessionSettingsRepositoryShape } from '../../ports/session-settings-repository'
import { SettingsService } from '../../services/settings-service'
import {
  clearAgentLoopInteractionBrokerForTests,
  submitAgentLoopInteractionResponse,
} from '../agent-loop-interaction-broker'
import { createUsageLimitPause } from '../usage-limit-pause'

const SESSION_ID = SessionId('paused-session')
const RUN_ID = 'run-1'
const FAILED_AT = Date.UTC(2026, 11, 18, 12, 0)
const MINUTE_MS = 60_000
const USAGE_LIMIT = 'You have hit your ChatGPT usage limit (plus plan). Try again in ~33 min.'
const NO_RESET =
  'The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.'
const CREDITS = 'Your credit balance is too low to access the Anthropic API.'
const RATE_LIMIT = '429 Too Many Requests - please try again later'

const directories: string[] = []

afterEach(() => {
  clearAgentLoopInteractionBrokerForTests()
  while (directories.length > 0) rmSync(directories.pop() ?? '', { recursive: true, force: true })
})

function provider(id: string, models: readonly (readonly [string, boolean])[]) {
  return fromPartial<ProviderCapabilities>({
    id,
    displayName: id === 'openai-codex' ? 'ChatGPT' : id,
    models: models.map(([modelId, available]) => ({ id: `${id}/${modelId}`, modelId, available })),
  })
}

const PROVIDERS = [
  provider('openai-codex', [['gpt-6', true]]),
  provider('anthropic', [['opus', true]]),
  provider('blocked', [['m', true]]),
  provider('google', [
    ['gemini', true],
    ['offline', false],
  ]),
]

const SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  enabledModels: [
    'openai-codex/gpt-6',
    'google/gemini',
    'blocked/m',
    'google/offline',
    'anthropic/opus',
  ].map(SupportedModelId),
  // The project's restriction refuses this provider (ADR 0071).
  providerRestrictions: { blocked: false },
}

function services() {
  return Layer.mergeAll(
    Layer.succeed(ProviderService, {
      get: (id) => Effect.succeed(PROVIDERS.find((entry) => entry.id === id)),
      getAll: () => Effect.succeed(PROVIDERS),
      getProviderForModel: () => Effect.die(new Error('not used')),
      isKnownModel: () => Effect.succeed(true),
    }),
    Layer.succeed(SettingsService, {
      get: () => Effect.succeed(SETTINGS),
      update: () => Effect.void,
      initialize: () => Effect.void,
      flushForTests: () => Effect.void,
    }),
  )
}

function projectDirectory() {
  const directory = mkdtempSync(path.join(tmpdir(), 'openwaggle-usage-limit-project-'))
  directories.push(directory)
  return directory
}

async function pauseWith(options: { readonly controller?: AbortController } = {}) {
  const events: AgentTransportEvent[] = []
  const sleeps: number[] = []
  const controller = options.controller ?? new AbortController()
  const setModel = vi.fn<SessionSettingsRepositoryShape['setModel']>(() =>
    Effect.succeed({ changed: true }),
  )
  const pause = await Effect.runPromise(
    createUsageLimitPause({
      sessionId: SESSION_ID,
      runId: RUN_ID,
      projectPath: projectDirectory(),
      runModel: SupportedModelId('openai-codex/gpt-6'),
      onEvent: (event) => events.push(event),
      signal: controller.signal,
      sessionSettings: { setModel, setThinkingLevel: () => Effect.succeed({ changed: true }) },
      now: () => FAILED_AT,
      sleep: (ms, signal) => {
        sleeps.push(ms)
        return Promise.resolve(!signal.aborted)
      },
    }).pipe(Effect.provide(services())),
  )
  return { pause, events, sleeps, setModel, controller }
}

function pausedCard(events: readonly AgentTransportEvent[]) {
  const request = events.find(
    (event): event is Extract<AgentTransportEvent, { type: 'agent_interaction_request' }> =>
      event.type === 'agent_interaction_request',
  )
  if (request?.interaction.kind !== 'confirm') throw new Error('Expected a paused Run')
  return request.interaction
}

async function waitForCard(events: readonly AgentTransportEvent[]) {
  await vi.waitFor(() => pausedCard(events))
  return pausedCard(events)
}

function answer(
  card: AgentLoopConfirmInteraction,
  response: AgentLoopInteractionResponse,
  respondent: 'person' | 'automation' = 'person',
) {
  return submitAgentLoopInteractionResponse(
    {
      sessionId: SESSION_ID,
      runId: RUN_ID,
      interactionId: card.interactionId,
      kind: 'confirm',
      response,
    },
    { respondent, channel: 'response' },
  )
}

const failure = (errorMessage: string) => ({
  errorMessage,
  model: 'openai-codex/gpt-6',
  failedAt: FAILED_AT,
})

describe('the usage-limit pause (ADR 0091)', () => {
  it.each([
    ['a usage limit', USAGE_LIMIT, true],
    ['exhausted credits', CREDITS, true],
    ['a rate limit, which Pi retries', RATE_LIMIT, false],
  ])('pauses on %s: %s', async (_name, message, pauses) => {
    const { pause } = await pauseWith()
    expect(pause.pauses(message)).toBe(pauses)
  })

  it('asks only the person, preselects nothing, and offers allowed models off the limited provider', async () => {
    const { pause, events } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(card).toMatchObject({
      title: 'ChatGPT limit reached',
      purpose: 'user-input',
      respondents: 'person',
      usageLimit: {
        limit: 'usage-limit-reached',
        provider: 'openai-codex',
        model: 'openai-codex/gpt-6',
        // In the person's order: no restricted, unavailable or limited provider's model.
        choices: ['google/gemini', 'anthropic/opus'],
        resetsAt: FAILED_AT + 33 * MINUTE_MS,
      },
    })
    // An accepted answer without a pick continues on nothing.
    expect(answer(card, { kind: 'confirm', accepted: true })).toMatchObject({
      ok: false,
      error: { code: 'invalid-response-payload' },
    })
    expect(
      answer(card, {
        kind: 'confirm',
        accepted: true,
        usageLimit: { choice: 'continue', model: 'blocked/m' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'invalid-response-payload' } })

    answer(card, { kind: 'confirm', accepted: false })
    await expect(decision).resolves.toEqual({ kind: 'stop' })
  })

  it('refuses an agent’s answer and shows a Worker’s parent that the person acts next', async () => {
    const { pause, events } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(
      answer(
        card,
        { kind: 'confirm', accepted: true, usageLimit: { choice: 'wait-for-reset' } },
        'automation',
      ),
    ).toEqual({
      ok: false,
      error: {
        code: 'interaction-requires-person',
        message: 'Only a person can answer a usage-limit pause; it is waiting in the app.',
      },
    })
    expect(
      hiveNextActor({ delegationState: 'working', pendingRequest: hivePendingRequestOf(card) }),
    ).toEqual({ nextActor: 'user', reason: 'awaiting-answer' })

    answer(card, { kind: 'confirm', accepted: false })
    await decision
  })

  it('Continue makes the picked model the Session’s from inside the paused Run', async () => {
    const { pause, events, setModel } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    expect(
      answer(card, {
        kind: 'confirm',
        accepted: true,
        usageLimit: { choice: 'continue', model: 'anthropic/opus' },
      }),
    ).toMatchObject({ ok: true })

    await expect(decision).resolves.toEqual({ kind: 'continue', model: 'anthropic/opus' })
    expect(setModel).toHaveBeenCalledWith(SESSION_ID, 'anthropic/opus', { forRun: RUN_ID })
  })

  it('Wait for reset waits until the provider’s reset time, then retries', async () => {
    const { pause, events, sleeps } = await pauseWith()
    const decision = pause.decide(failure(USAGE_LIMIT))
    const card = await waitForCard(events)

    answer(card, { kind: 'confirm', accepted: true, usageLimit: { choice: 'wait-for-reset' } })

    await expect(decision).resolves.toEqual({ kind: 'retry' })
    expect(sleeps).toEqual([33 * MINUTE_MS])
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'auto_retry_start', delayMs: 33 * MINUTE_MS }),
    )
  })

  it('offers no Wait for reset when the provider named no reset time', async () => {
    const { pause, events } = await pauseWith()
    const decision = pause.decide(failure(NO_RESET))
    const card = await waitForCard(events)

    expect(card.usageLimit?.resetsAt).toBeUndefined()
    expect(
      answer(card, { kind: 'confirm', accepted: true, usageLimit: { choice: 'wait-for-reset' } }),
    ).toMatchObject({ ok: false, error: { code: 'invalid-response-payload' } })

    answer(card, { kind: 'confirm', accepted: false })
    await decision
  })

  it('Stop ends the Run on the limit’s error, as the usage-limit card shows it', async () => {
    const { pause, events } = await pauseWith()
    pause.endRun(USAGE_LIMIT)

    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'agent_end',
        reason: 'error',
        error: expect.objectContaining({ code: 'usage-limit-reached' }),
      }),
    )
  })

  it('ends without a decision when the Run is stopped while it waits', async () => {
    const { pause, events, controller } = await pauseWith()
    const decision = pause.decide(failure(CREDITS))
    await waitForCard(events)

    controller.abort()

    await expect(decision).resolves.toEqual({ kind: 'cancelled' })
  })
})
