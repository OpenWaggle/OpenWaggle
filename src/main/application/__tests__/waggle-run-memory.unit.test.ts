import path from 'node:path'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it } from 'vitest'
import { createCombMemoryProvider } from '../../adapters/memory/comb-memory-provider'
import { NoteId } from '../../domain/memory/note'
import type { AgentKernelRunInput } from '../../ports/agent-kernel-service'
import { EnvironmentIdentity } from '../../ports/environment-identity'
import { MemoryProvider } from '../../ports/memory-provider'
import { SettingsService } from '../../services/settings-service'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { executeWaggleRun } from '../waggle-run-service'
import {
  resetWaggleRunServiceMocks,
  runMock,
  selectedModel,
  sessionId,
  TestLayer,
  waggleConfig,
} from './waggle-run-service.test-harness'

/** The kernel input of a Waggle in a project whose Sessions read Personal notes. */
async function waggleKernelInput(options: { readonly agentMemoryOff?: true } = {}) {
  const provider = createCombMemoryProvider({
    personalFolder: path.join(await temporaryTestDirectory('waggle-memory-'), 'personal'),
  })
  await Effect.runPromise(
    provider.save({
      scope: { kind: 'personal' },
      note: {
        id: NoteId('n_0000000001aaaaaaaaaaaaaaaa'),
        environmentId: 'env-home',
        text: 'Answers in Spanish.',
        load: 'always',
        createdAt: 1,
        updatedAt: 1,
        generatedBy: 'user',
      },
    }),
  )
  await Effect.runPromise(
    executeWaggleRun({
      sessionId,
      runId: 'run-waggle-memory',
      payload: { text: 'Review the plan', attachments: [] },
      model: selectedModel,
      config: waggleConfig,
      signal: new AbortController().signal,
      onEvent: () => undefined,
      onTurnEvent: () => undefined,
      ...options,
    }).pipe(
      Effect.provideService(SettingsService, {
        get: () =>
          Effect.succeed({
            ...DEFAULT_SETTINGS,
            selectedModel,
            memoryPersonalNotesInProjects: true,
          }),
        update: () => Effect.void,
        initialize: () => Effect.void,
        flushForTests: () => Effect.void,
      }),
      Effect.provideService(MemoryProvider, provider),
      Effect.provideService(EnvironmentIdentity, { current: () => Effect.succeed('env-home') }),
      Effect.provide(TestLayer),
    ),
  )
  const [input]: AgentKernelRunInput[] = runMock.mock.calls[0] ?? []
  return input
}

describe('Memory in a Waggle Run (#622 decision 4)', () => {
  beforeEach(() => {
    resetWaggleRunServiceMocks()
  })

  it('reads the notes its Session reads and can only search them', async () => {
    const input = await waggleKernelInput()

    expect(input?.memory?.opening).toMatchObject({
      text: expect.stringContaining('Answers in Spanish.'),
    })
    expect(input?.memory?.tools.map((tool) => tool.name)).toEqual(['search_notes'])
  })

  it('gets none when the Agent definition says memory: false', async () => {
    const input = await waggleKernelInput({ agentMemoryOff: true })

    expect(input).toBeDefined()
    expect(input).not.toHaveProperty('memory')
  })
})
