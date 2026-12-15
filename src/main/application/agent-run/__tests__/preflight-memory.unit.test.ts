import path from 'node:path'
import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { createCombMemoryProvider } from '../../../adapters/memory/comb-memory-provider'
import { type AgentKernelRunInput, AgentKernelService } from '../../../ports/agent-kernel-service'
import { EnvironmentIdentity } from '../../../ports/environment-identity'
import { MemoryProvider } from '../../../ports/memory-provider'
import { ProviderService } from '../../../ports/provider-service'
import { SessionProjectionRepository } from '../../../ports/session-projection-repository'
import { SettingsService } from '../../../services/settings-service'
import { temporaryTestDirectory } from '../../../test-support/temporary-test-directory'
import { EmptyExtensionRuntimeLayer } from '../../__tests__/extension-runtime-test-layer'
import { quietRunMemoryContext } from './preflight-test-support'

const session = fromPartial<SessionDetail>({
  id: SessionId('chat-1'),
  projectPath: null,
  chatFolderPath: '/home/.openwaggle/chats/2026-12-15-trip-chat0001',
  messages: [],
})

vi.mock('../../pi-session-projection-refresh', async () => {
  const { succeed } = await import('effect/Effect')
  return { loadSessionForRun: () => succeed(session) }
})

const { loadAgentRunPreflight } = await import('../preflight')
const { runAgentKernel } = await import('../kernel')

/** The kernel input of a Chat Run started with Memory for Chats set as given. */
async function kernelInputWith(
  memoryInChats: boolean,
  runInput: { readonly worker?: true; readonly agentMemoryOff?: true } = {},
) {
  const runs: AgentKernelRunInput[] = []
  const folder = path.join(await temporaryTestDirectory('preflight-memory-'), 'personal')
  const layer = Layer.mergeAll(
    Layer.succeed(ProviderService, fromPartial({ isKnownModel: () => Effect.succeed(true) })),
    Layer.succeed(
      SettingsService,
      fromPartial({ get: () => Effect.succeed({ ...DEFAULT_SETTINGS, memoryInChats }) }),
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
    Layer.succeed(MemoryProvider, createCombMemoryProvider({ personalFolder: folder })),
    Layer.succeed(EnvironmentIdentity, { current: () => Effect.succeed('env-home') }),
    EmptyExtensionRuntimeLayer,
  )
  const input = fromPartial<Parameters<typeof loadAgentRunPreflight>[0]>({
    sessionId: session.id,
    runId: 'run-1',
    model: SupportedModelId('fake/fake-model'),
    payload: { text: 'Plan the trip', attachments: [] },
    ...runInput,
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

describe('a Chat Run and Settings > Memory for Chats', () => {
  it.each([
    ['a Chat Run', {}, ['save_note', 'search_notes']],
    ["a Chat's Worker, which may not save", { worker: true }, ['search_notes']],
  ] as const)(
    'hands the agent kernel Memory for %s when it is on',
    async (_label, runInput, tools) => {
      const input = await kernelInputWith(true, runInput)
      expect(input?.memory?.opening).toMatchObject({ kind: 'loaded', text: '' })
      expect(input?.memory?.tools.map((tool) => tool.name)).toEqual(tools)
    },
  )

  it.each([
    ['it is off', false, {}],
    ['the Agent definition says memory: false', true, { agentMemoryOff: true }],
  ] as const)('hands none when %s', async (_label, memoryInChats, runInput) => {
    await expect(kernelInputWith(memoryInChats, runInput)).resolves.not.toHaveProperty('memory')
  })
})
