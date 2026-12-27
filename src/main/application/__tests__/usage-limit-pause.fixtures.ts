/** The usage-limit pause's test harness: a real broker, fake providers and settings (ADR 0092). */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type {
  AgentLoopConfirmInteraction,
  AgentLoopInteractionResponse,
} from '@shared/types/agent-loop-interaction'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import {
  DEFAULT_SETTINGS,
  DEFAULT_THINKING_LEVEL,
  type Settings,
  type ThinkingLevel,
} from '@shared/types/settings'
import type { AgentTransportEvent } from '@shared/types/stream'
import { fromPartial } from '@total-typescript/shoehorn'
import { Effect, Layer } from 'effect'
import { vi } from 'vitest'
import type { ProviderCapabilities } from '../../ports/provider-service'
import { ProviderService } from '../../ports/provider-service'
import type { SessionSettingsRepositoryShape } from '../../ports/session-settings-repository'
import { SettingsService } from '../../services/settings-service'
import {
  clearAgentLoopInteractionBrokerForTests,
  submitAgentLoopInteractionResponse,
} from '../agent-loop-interaction-broker'
import { createUsageLimitPause } from '../usage-limit-pause'

export const SESSION_ID = SessionId('paused-session')
export const RUN_ID = 'run-1'
export const FAILED_AT = Date.UTC(2026, 11, 18, 12, 0)
export const MINUTE_MS = 60_000
export const USAGE_LIMIT =
  'You have hit your ChatGPT usage limit (plus plan). Try again in ~33 min.'
export const NO_RESET =
  'The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.'
export const CREDITS = 'Your credit balance is too low to access the Anthropic API.'
export const RATE_LIMIT = '429 Too Many Requests - please try again later'

const directories: string[] = []

/** Clears the broker, the settings a test changed and the project directories; call in afterEach. */
export function resetUsageLimitPauseFixtures() {
  clearAgentLoopInteractionBrokerForTests()
  settings = SETTINGS
  while (directories.length > 0) rmSync(directories.pop() ?? '', { recursive: true, force: true })
}

/** The settings the pause reads from now on, as when a project's restriction changes. */
export function useSettings(next: Settings) {
  settings = next
}

function provider(
  id: string,
  models: readonly (readonly [string, boolean, readonly ThinkingLevel[]])[],
) {
  return fromPartial<ProviderCapabilities>({
    id,
    displayName: id === 'openai-codex' ? 'ChatGPT' : id,
    models: models.map(([modelId, available, availableThinkingLevels]) => ({
      id: `${id}/${modelId}`,
      modelId,
      available,
      availableThinkingLevels,
    })),
  })
}

const PROVIDERS = [
  provider('openai-codex', [['gpt-6', true, ['off', 'low', 'medium', 'high', 'xhigh']]]),
  provider('anthropic', [['opus', true, ['off', 'minimal', 'low', 'medium', 'high', 'max']]]),
  provider('blocked', [['m', true, ['off', 'medium']]]),
  provider('google', [
    ['gemini', true, ['off', 'low', 'medium', 'high']],
    ['offline', false, ['off', 'medium']],
  ]),
]

export const SETTINGS: Settings = {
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

let settings = SETTINGS

function services() {
  return Layer.mergeAll(
    Layer.succeed(ProviderService, {
      get: (id) => Effect.succeed(PROVIDERS.find((entry) => entry.id === id)),
      getAll: () => Effect.succeed(PROVIDERS),
      getProviderForModel: () => Effect.die(new Error('not used')),
      isKnownModel: () => Effect.succeed(true),
    }),
    Layer.succeed(SettingsService, {
      get: () => Effect.sync(() => settings),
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

/** A wait for an automatic resume (#735) that the test ends with `fire`. */
export interface ResumeWait {
  readonly at: number
  readonly signal: AbortSignal
  readonly fire: () => void
}

export async function pauseWith(
  options: {
    readonly controller?: AbortController
    readonly thinkingLevel?: ThinkingLevel
    /** The pause's clock; FAILED_AT when not given. */
    readonly now?: () => number
  } = {},
) {
  const events: AgentTransportEvent[] = []
  const sleeps: number[] = []
  const resumeWaits: ResumeWait[] = []
  const controller = options.controller ?? new AbortController()
  const setModel = vi.fn<SessionSettingsRepositoryShape['setModel']>(() =>
    Effect.succeed({ changed: true }),
  )
  const setThinkingLevel = vi.fn<SessionSettingsRepositoryShape['setThinkingLevel']>(() =>
    Effect.succeed({ changed: true }),
  )
  const pause = await Effect.runPromise(
    createUsageLimitPause({
      sessionId: SESSION_ID,
      runId: RUN_ID,
      projectPath: projectDirectory(),
      runModel: SupportedModelId('openai-codex/gpt-6'),
      thinkingLevel: options.thinkingLevel ?? DEFAULT_THINKING_LEVEL,
      onEvent: (event) => events.push(event),
      signal: controller.signal,
      sessionSettings: { setModel, setThinkingLevel },
      now: options.now ?? (() => FAILED_AT),
      sleep: (ms, signal) => {
        sleeps.push(ms)
        return Promise.resolve(!signal.aborted)
      },
      sleepUntil: (at, signal) =>
        new Promise<boolean>((resolve) => {
          signal.addEventListener('abort', () => resolve(false), { once: true })
          resumeWaits.push({ at, signal, fire: () => resolve(!signal.aborted) })
        }),
    }).pipe(Effect.provide(services())),
  )
  return { pause, events, sleeps, resumeWaits, setModel, setThinkingLevel, controller }
}

export function pausedCard(events: readonly AgentTransportEvent[]) {
  const request = events.find(
    (event): event is Extract<AgentTransportEvent, { type: 'agent_interaction_request' }> =>
      event.type === 'agent_interaction_request',
  )
  if (request?.interaction.kind !== 'confirm') throw new Error('Expected a paused Run')
  return request.interaction
}

export function pausedCards(events: readonly AgentTransportEvent[]) {
  return events.flatMap((event) =>
    event.type === 'agent_interaction_request' && event.interaction.kind === 'confirm'
      ? [event.interaction]
      : [],
  )
}

export async function waitForCard(events: readonly AgentTransportEvent[]) {
  await vi.waitFor(() => pausedCard(events))
  return pausedCard(events)
}

export function answer(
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

export const failure = (errorMessage: string) => ({
  errorMessage,
  model: 'openai-codex/gpt-6',
  failedAt: FAILED_AT,
})
