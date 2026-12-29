import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS, type ThinkingLevel } from '@shared/types/settings'
import type { AgentTransportEvent } from '@shared/types/stream'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentKernelService } from '../../../ports/agent-kernel-service'
import { ProviderService } from '../../../ports/provider-service'
import { SessionProjectionRepository } from '../../../ports/session-projection-repository'
import { SessionSettingsRepository } from '../../../ports/session-settings-repository'
import { SettingsService } from '../../../services/settings-service'
import { EmptyExtensionRuntimeLayer } from '../../__tests__/extension-runtime-test-layer'
import {
  clearAgentLoopInteractionBrokerForTests,
  submitAgentLoopInteractionResponse,
} from '../../agent-loop-interaction-broker'
import { createRunToolRecord } from '../../memory/run-tool-record'

let currentSession: SessionDetail = fromPartial<SessionDetail>({
  id: SessionId('session-1'),
  projectPath: null,
  messages: [],
})

vi.mock('../../pi-session-projection-refresh', async () => {
  const { sync } = await import('effect/Effect')
  return { loadSessionForRun: () => sync(() => currentSession) }
})

const { loadAgentRunPreflight } = await import('../preflight')

afterEach(() => {
  clearAgentLoopInteractionBrokerForTests()
})

describe('loadAgentRunPreflight usage-limit pause thinking level (#689)', () => {
  it.each([
    ['run input thinkingLevel', 'low', 'high', 'low'],
    ['session executionThinkingLevel', undefined, 'high', 'high'],
    ['default thinkingLevel when neither is set', undefined, undefined, 'medium'],
  ] as const)(
    'passes %s to createUsageLimitPause',
    async (_label, inputThinkingLevel, executionThinkingLevel, expected) => {
      currentSession = fromPartial<SessionDetail>({
        id: SessionId('session-1'),
        projectPath: null,
        messages: [],
        ...(executionThinkingLevel === undefined ? {} : { executionThinkingLevel }),
      })
      const events: AgentTransportEvent[] = []
      const layer = Layer.mergeAll(
        Layer.succeed(
          ProviderService,
          fromPartial({
            isKnownModel: () => Effect.succeed(true),
            get: () => Effect.succeed(undefined),
            getAll: () => Effect.succeed([]),
          }),
        ),
        Layer.succeed(
          SettingsService,
          fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) }),
        ),
        Layer.succeed(
          SessionProjectionRepository,
          fromPartial({ assignProvisionalTitle: () => Effect.succeed(false) }),
        ),
        Layer.succeed(
          SessionSettingsRepository,
          fromPartial({
            setModel: () => Effect.succeed({ changed: true }),
            setThinkingLevel: () => Effect.succeed({ changed: true }),
          }),
        ),
        Layer.succeed(
          AgentKernelService,
          fromPartial({ listExtensionCommands: () => Effect.succeed([]) }),
        ),
        EmptyExtensionRuntimeLayer,
      )
      const controller = new AbortController()
      const preflight = await Effect.runPromise(
        loadAgentRunPreflight(
          fromPartial({
            sessionId: currentSession.id,
            runId: 'run-1',
            model: SupportedModelId('openai-codex/gpt-6'),
            ...(inputThinkingLevel === undefined ? {} : { thinkingLevel: inputThinkingLevel }),
            payload: { text: 'hello', attachments: [] },
            signal: controller.signal,
          }),
          {
            toolRecord: createRunToolRecord({
              sessionId: 'session-1',
              hiveWake: false,
              changeRequestWatchWake: false,
              visualizationCheckWake: false,
            }),
            onEvent: (event) => events.push(event),
          },
        ).pipe(Effect.provide(layer)),
      )
      if (!preflight.ok || !preflight.usageLimitPause) {
        throw new Error('Expected preflight with usageLimitPause')
      }
      const decision = preflight.usageLimitPause.decide({
        errorMessage: 'You have hit your ChatGPT usage limit (plus plan).',
        model: 'openai-codex/gpt-6',
        failedAt: 1,
      })
      const card = await vi.waitFor(() => {
        const found = events.find(
          (event): event is Extract<AgentTransportEvent, { type: 'agent_interaction_request' }> =>
            event.type === 'agent_interaction_request',
        )
        if (found?.interaction.kind !== 'confirm') throw new Error('Waiting for pause card')
        return found.interaction
      })
      const observed: ThinkingLevel | undefined = card.usageLimit?.thinkingLevel
      expect(observed).toBe(expected)

      submitAgentLoopInteractionResponse(
        {
          sessionId: currentSession.id,
          runId: 'run-1',
          interactionId: card.interactionId,
          kind: 'confirm',
          response: { kind: 'confirm', accepted: false },
        },
        { respondent: 'person', channel: 'response' },
      )
      await expect(decision).resolves.toEqual({ kind: 'stop' })
    },
  )
})
