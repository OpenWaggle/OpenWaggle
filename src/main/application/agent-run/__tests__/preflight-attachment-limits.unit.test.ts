import type { PreparedAttachment } from '@shared/types/agent'
import { MessageId, SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { WAGGLE_INHERIT_MODEL, type WaggleInvocation } from '@shared/types/waggle'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { AgentKernelService } from '../../../ports/agent-kernel-service'
import { type ProviderModelCapabilities, ProviderService } from '../../../ports/provider-service'
import { SessionProjectionRepository } from '../../../ports/session-projection-repository'
import { SettingsService } from '../../../services/settings-service'
import { EmptyExtensionRuntimeLayer } from '../../__tests__/extension-runtime-test-layer'
import { quietRunMemoryContext } from './preflight-test-support'

const state = vi.hoisted(() => {
  const value: { session: SessionDetail | undefined } = { session: undefined }
  return value
})

vi.mock('../../pi-session-projection-refresh', async () => {
  const { succeed } = await import('effect/Effect')
  return { loadSessionForRun: () => succeed(state.session) }
})

const { loadAgentRunPreflight } = await import('../preflight')

const VISION_MODEL = SupportedModelId('openai/gpt-5.4')
const TEXT_ONLY_MODEL = SupportedModelId('deepseek/deepseek-chat')
const LIMITED_VISION_MODEL = SupportedModelId('anthropic/limited-vision')
const REMOVED_VIRTUAL_MODEL = SupportedModelId('qa-router/auto')

const CATALOG_MODELS: readonly ProviderModelCapabilities[] = [
  fromPartial<ProviderModelCapabilities>({
    id: VISION_MODEL,
    modelId: 'gpt-5.4',
    name: 'GPT-5.4',
    input: ['text', 'image'],
  }),
  fromPartial<ProviderModelCapabilities>({
    id: TEXT_ONLY_MODEL,
    modelId: 'deepseek-chat',
    name: 'DeepSeek Text',
    input: ['text'],
  }),
  fromPartial<ProviderModelCapabilities>({
    id: LIMITED_VISION_MODEL,
    modelId: 'limited-vision',
    name: 'Limited Vision',
    input: ['text', 'image'],
    inputLimits: { images: { maxPerMessage: 1 } },
  }),
]

const TestLayer = Layer.mergeAll(
  Layer.succeed(
    ProviderService,
    fromPartial({
      isKnownModel: (modelId: string) =>
        Effect.succeed(CATALOG_MODELS.some((model) => model.id === modelId)),
      getProviderForModel: (modelId: string) => {
        const match = CATALOG_MODELS.find((model) => model.id === modelId)
        return match
          ? Effect.succeed(fromPartial({ models: [match] }))
          : Effect.fail(fromPartial({ message: `Unknown model: ${modelId}` }))
      },
    }),
  ),
  Layer.succeed(SettingsService, fromPartial({ get: () => Effect.succeed(DEFAULT_SETTINGS) })),
  Layer.succeed(
    SessionProjectionRepository,
    fromPartial({ assignProvisionalTitle: () => Effect.succeed(false) }),
  ),
  Layer.succeed(
    AgentKernelService,
    fromPartial({ listExtensionCommands: () => Effect.succeed([]) }),
  ),
  EmptyExtensionRuntimeLayer,
)

function makeImageAttachment(id: string) {
  return {
    id,
    kind: 'image',
    name: `${id}.png`,
    path: `/tmp/${id}.png`,
    mimeType: 'image/png',
    sizeBytes: 128,
    extractedText: '',
  } satisfies PreparedAttachment
}

function runPreflight(input: {
  readonly model: SupportedModelId
  readonly attachments: readonly PreparedAttachment[]
  readonly messages?: SessionDetail['messages']
  readonly waggle?: WaggleInvocation
}) {
  state.session = fromPartial<SessionDetail>({
    id: SessionId('session-1'),
    projectPath: '/project',
    messages: input.messages ?? [],
  })
  return Effect.runPromise(
    loadAgentRunPreflight(
      fromPartial({
        sessionId: SessionId('session-1'),
        model: input.model,
        payload: {
          text: 'Inspect this',
          attachments: input.attachments,
          ...(input.waggle ? { waggle: input.waggle } : {}),
        },
      }),
      quietRunMemoryContext(),
    ).pipe(Effect.provide(TestLayer)),
  )
}

function waggleWithModels(
  firstModel: SupportedModelId | typeof WAGGLE_INHERIT_MODEL,
  secondModel: SupportedModelId | typeof WAGGLE_INHERIT_MODEL,
) {
  return {
    presetId: 'review',
    presetName: 'Code Review',
    source: 'user',
    config: {
      mode: 'sequential',
      agents: [
        { label: 'Architect', model: firstModel, roleDescription: 'Plan', color: 'blue' },
        { label: 'Reviewer', model: secondModel, roleDescription: 'Review', color: 'amber' },
      ],
      stop: { stopEarlyOnAgreement: true, maxTurns: 2 },
    },
  } satisfies WaggleInvocation
}

describe('agent-run preflight attachment capability validation', () => {
  it('refuses image attachments on a text-only model with a clear message naming the model', async () => {
    await expect(
      runPreflight({
        model: TEXT_ONLY_MODEL,
        attachments: [makeImageAttachment('img-1')],
      }),
    ).resolves.toMatchObject({
      ok: false,
      result: {
        outcome: 'invalid-model',
        message: 'DeepSeek Text does not support image attachments.',
      },
    })
  })

  it('refuses when attached images exceed the model inputLimits.images.maxPerMessage', async () => {
    await expect(
      runPreflight({
        model: LIMITED_VISION_MODEL,
        attachments: [makeImageAttachment('img-1'), makeImageAttachment('img-2')],
      }),
    ).resolves.toMatchObject({
      ok: false,
      result: {
        outcome: 'invalid-model',
        message: 'Limited Vision accepts at most 1 image per message.',
      },
    })
  })

  it('falls back to lastAnsweringModelReference when the requested model is no longer in the catalog', async () => {
    const messages = [
      {
        id: MessageId('assistant-1'),
        role: 'assistant' as const,
        parts: [],
        model: TEXT_ONLY_MODEL,
        createdAt: 1,
      },
    ]

    await expect(
      runPreflight({
        model: REMOVED_VIRTUAL_MODEL,
        attachments: [makeImageAttachment('img-1')],
        messages,
      }),
    ).resolves.toMatchObject({
      ok: false,
      result: {
        outcome: 'invalid-model',
        message: 'DeepSeek Text does not support image attachments.',
      },
    })
  })

  // Review finding: Waggle must refuse up front when a later agent uses a text-only model instead
  // of failing mid-collaboration after earlier turns ran.
  it('validates every participating Waggle agent model before starting the Run', async () => {
    await expect(
      runPreflight({
        model: VISION_MODEL,
        attachments: [makeImageAttachment('img-1')],
        waggle: waggleWithModels(WAGGLE_INHERIT_MODEL, TEXT_ONLY_MODEL),
      }),
    ).resolves.toMatchObject({
      ok: false,
      result: {
        outcome: 'invalid-model',
        message: 'DeepSeek Text does not support image attachments.',
      },
    })

    await expect(
      runPreflight({
        model: VISION_MODEL,
        attachments: [makeImageAttachment('img-1')],
        waggle: waggleWithModels(WAGGLE_INHERIT_MODEL, LIMITED_VISION_MODEL),
      }),
    ).resolves.toMatchObject({ ok: true })
  })
})
