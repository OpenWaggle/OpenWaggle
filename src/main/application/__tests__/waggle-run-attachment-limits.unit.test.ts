import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { beforeEach, describe, expect, it } from 'vitest'
import { type ProviderModelCapabilities, ProviderService } from '../../ports/provider-service'
import { executeWaggleRun } from '../waggle-run-service'
import {
  recordActiveRunMock,
  resetWaggleRunServiceMocks,
  runMock,
  selectedModel,
  sessionId,
  TestLayer,
  waggleConfig,
} from './waggle-run-service.test-harness'
import {
  HOST_RESOLVED_ATTACHMENT,
  HOST_RESOLVED_PUBLIC_ATTACHMENT,
} from './waggle-run-service-attachment-test-fixture'

describe('executeWaggleRun attachment capability validation', () => {
  beforeEach(() => {
    resetWaggleRunServiceMocks()
  })

  // Review finding: Waggle must refuse up front when a later agent uses a text-only model and an
  // image attachment is included, rather than failing mid-collaboration.
  it('refuses before invoking the kernel when a participating Waggle agent does not support image attachments', async () => {
    const models = new Map<string, ProviderModelCapabilities>([
      [
        waggleConfig.agents[0].model,
        fromPartial({
          id: waggleConfig.agents[0].model,
          modelId: 'gpt-5.4',
          name: 'GPT-5.4',
          input: ['text', 'image'],
        }),
      ],
      [
        waggleConfig.agents[1].model,
        fromPartial({
          id: waggleConfig.agents[1].model,
          modelId: 'claude-sonnet-4-5',
          name: 'Text-Only Reviewer',
          input: ['text'],
        }),
      ],
    ])
    const providerLayer = Layer.succeed(
      ProviderService,
      fromPartial({
        isKnownModel: () => Effect.succeed(true),
        getProviderForModel: (model: string) =>
          Effect.succeed(fromPartial({ models: models.has(model) ? [models.get(model)] : [] })),
      }),
    )

    const result = await Effect.runPromise(
      executeWaggleRun({
        sessionId,
        runId: 'run-waggle-text-only-second-agent',
        payload: {
          text: 'Inspect this screenshot',
          attachments: [HOST_RESOLVED_PUBLIC_ATTACHMENT],
        },
        hydratedAttachments: [HOST_RESOLVED_ATTACHMENT],
        model: selectedModel,
        config: waggleConfig,
        signal: new AbortController().signal,
        onEvent: () => undefined,
        onTurnEvent: () => undefined,
      }).pipe(Effect.provide(Layer.merge(TestLayer, providerLayer))),
    )

    expect(result).toEqual({
      outcome: 'validation-error',
      message: 'Text-Only Reviewer does not support image attachments.',
      code: 'validation-error',
    })
    expect(runMock).not.toHaveBeenCalled()
    expect(recordActiveRunMock).not.toHaveBeenCalled()
  })
})
