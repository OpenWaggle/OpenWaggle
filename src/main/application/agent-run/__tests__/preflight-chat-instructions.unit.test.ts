import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { type AgentKernelRunInput, AgentKernelService } from '../../../ports/agent-kernel-service'
import { ProviderService } from '../../../ports/provider-service'
import { SessionProjectionRepository } from '../../../ports/session-projection-repository'
import { SettingsService } from '../../../services/settings-service'
import { EmptyExtensionRuntimeLayer } from '../../__tests__/extension-runtime-test-layer'
import { quietRunMemoryContext } from './preflight-test-support'

const session = fromPartial<SessionDetail>({
  id: SessionId('chat-1'),
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-12-04-split-the-rent-chat0001',
  messages: [],
})

vi.mock('../../pi-session-projection-refresh', async () => {
  const { succeed } = await import('effect/Effect')
  return { loadSessionForRun: () => succeed(session) }
})

const { loadAgentRunPreflight } = await import('../preflight')
const { runAgentKernel } = await import('../kernel')

const MODEL = SupportedModelId('fake/fake-model')

/** The kernel input of a Run started while Settings hold these Chat instructions. */
async function kernelInputWith(chatInstructions: string) {
  const runs: AgentKernelRunInput[] = []
  const layer = Layer.mergeAll(
    Layer.succeed(ProviderService, fromPartial({ isKnownModel: () => Effect.succeed(true) })),
    Layer.succeed(
      SettingsService,
      fromPartial({ get: () => Effect.succeed({ ...DEFAULT_SETTINGS, chatInstructions }) }),
    ),
    Layer.succeed(
      SessionProjectionRepository,
      fromPartial({ assignProvisionalTitle: () => Effect.succeed(false) }),
    ),
    Layer.succeed(
      AgentKernelService,
      fromPartial({
        listExtensionCommands: () => Effect.succeed([]),
        run: (input: AgentKernelRunInput) =>
          Effect.sync(() => {
            runs.push(input)
            return fromPartial({ newMessages: [] })
          }),
      }),
    ),
    EmptyExtensionRuntimeLayer,
  )
  const input = fromPartial<Parameters<typeof loadAgentRunPreflight>[0]>({
    sessionId: session.id,
    runId: 'run-1',
    model: MODEL,
    payload: { text: 'Split the rent', attachments: [] },
  })
  await Effect.runPromise(
    Effect.gen(function* () {
      const preflight = yield* loadAgentRunPreflight(input, quietRunMemoryContext())
      if (!preflight.ok) throw new Error('The preflight refused the Run')
      yield* runAgentKernel(input, { ...input.payload, attachments: [] }, preflight)
    }).pipe(Effect.provide(layer)),
  )
  return runs[0]
}

describe('a Run started while Settings hold Chat instructions', () => {
  it('hands them to the agent kernel', async () => {
    await expect(kernelInputWith('Answer in Portuguese.')).resolves.toMatchObject({
      chatInstructions: 'Answer in Portuguese.',
    })
  })

  it('hands none when they are blank', async () => {
    await expect(kernelInputWith(' \n ')).resolves.not.toHaveProperty('chatInstructions')
  })
})
