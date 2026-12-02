import type { ResolvedAgentDefinitionSnapshot } from '@shared/types/agent-definition'
import { SupportedModelId } from '@shared/types/brand'
import type { SessionLifecycleCommand } from '@shared/types/session-lifecycle'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import type { ProviderCapabilities, ProviderServiceShape } from '../../ports/provider-service'
import {
  projectModelAvailability,
  resolveSessionModels,
} from '../session-lifecycle-model-enforcement'

const PROJECT = '/project'

const appWideSettings: Settings = {
  ...DEFAULT_SETTINGS,
  selectedModel: SupportedModelId('openai/app-wide'),
  enabledModels: [SupportedModelId('openai/app-wide')],
}

const create: SessionLifecycleCommand = {
  operation: 'create',
  projectPath: PROJECT,
  workspace: { mode: 'local' },
}

async function startingModel(input: {
  readonly command?: SessionLifecycleCommand
  readonly settings?: Partial<Settings>
  readonly sharedDefault?: string
  readonly projectProviders?: Readonly<Record<string, boolean | readonly string[]>>
  readonly available?: readonly string[]
}) {
  const available = new Set(
    input.available ?? [
      'openai/app-wide',
      'anthropic/personal',
      'google/shared',
      String(DEFAULT_SETTINGS.selectedModel),
    ],
  )
  const exit = await Effect.runPromiseExit(
    resolveSessionModels({
      command: input.command ?? create,
      parent: undefined,
      definition: undefined,
      thinkingLevel: 'medium',
      settings: { ...appWideSettings, ...input.settings },
      projectPath: PROJECT,
      projectProviders: input.projectProviders,
      ...(input.sharedDefault === undefined ? {} : { projectDefaultModel: input.sharedDefault }),
      isModelAvailable: Effect.succeed((modelId: string) => available.has(modelId)),
    }),
  )
  return Exit.isSuccess(exit) ? exit.value.profile.modelId : exit
}

describe('a new Session starts on the deliberate default for its project', () => {
  it('uses the personal project default, even outside Enabled models, over the shared and app-wide ones', async () => {
    expect(
      await startingModel({
        settings: { selectedModelsByProject: { [PROJECT]: 'anthropic/personal' } },
        sharedDefault: 'google/shared',
      }),
    ).toBe('anthropic/personal')
  })

  it('skips a personal default Pi does not report available for the shared one', async () => {
    expect(
      await startingModel({
        settings: { selectedModelsByProject: { [PROJECT]: 'anthropic/personal' } },
        sharedDefault: 'google/shared',
        available: ['google/shared', 'openai/app-wide'],
      }),
    ).toBe('google/shared')
  })

  it("skips a shared default the project's providers refuse for the app-wide one", async () => {
    expect(
      await startingModel({
        settings: {
          enabledModels: [
            SupportedModelId('anthropic/first-enabled'),
            appWideSettings.selectedModel,
          ],
        },
        sharedDefault: 'google/shared',
        projectProviders: { google: false },
      }),
    ).toBe('openai/app-wide')
  })

  it("falls back to ADR 0071's first allowed enabled model when no default can run", async () => {
    expect(
      await startingModel({
        settings: {
          enabledModels: [
            appWideSettings.selectedModel,
            SupportedModelId('anthropic/first-enabled'),
          ],
        },
        projectProviders: { openai: false },
        available: [],
      }),
    ).toBe('anthropic/first-enabled')
  })

  it('falls back to the first allowed enabled model Pi reports available when no default can run', async () => {
    expect(
      await startingModel({
        settings: {
          enabledModels: [
            appWideSettings.selectedModel,
            SupportedModelId('google/signed-out'),
            SupportedModelId('anthropic/first-enabled'),
          ],
        },
        available: ['anthropic/first-enabled'],
      }),
    ).toBe('anthropic/first-enabled')
  })
})

const launch: SessionLifecycleCommand = {
  operation: 'launch',
  projectPath: PROJECT,
  objective: 'Do it.',
  attachmentIds: [],
}

const spawn: SessionLifecycleCommand = {
  operation: 'spawn',
  parentSessionId: 'session-parent',
  expectedParentRunId: 'run-parent',
  workspace: { mode: 'share-parent' },
  delegation: {
    objective: 'Do it.',
    deliverables: [],
    acceptanceCriteria: [],
    dependencies: [],
    resourceReferences: [],
  },
}

const namingDefinition: ResolvedAgentDefinitionSnapshot = {
  schemaVersion: 1,
  name: 'pinned',
  description: 'Pins a model.',
  model: 'openai/named',
  instructions: 'Do the task.',
  scope: 'project',
  sourcePath: '/project/.openwaggle/agents/pinned.md',
  contentDigest: 'a'.repeat(64),
}

const namingParent = {
  profile: { modelId: 'openai/named', thinkingLevel: 'high' as const },
  resolvedAgentSnapshot: undefined,
  authorizationCeiling: 'yolo' as const,
}

describe('a model named or inherited outranks every default', () => {
  it.each([
    {
      source: 'the request',
      command: { ...create, specialization: { modelId: 'openai/named' } },
    },
    { source: 'an Agent definition', command: launch, definition: namingDefinition },
    { source: 'the parent Session (a Worker)', command: spawn, parent: namingParent },
  ] satisfies readonly {
    readonly source: string
    readonly command: SessionLifecycleCommand
    readonly definition?: ResolvedAgentDefinitionSnapshot
    readonly parent?: typeof namingParent
  }[])('keeps the model $source names', async ({ command, ...context }) => {
    const exit = await Effect.runPromiseExit(
      resolveSessionModels({
        command,
        parent: 'parent' in context ? context.parent : undefined,
        definition: 'definition' in context ? context.definition : undefined,
        thinkingLevel: 'medium',
        settings: {
          ...appWideSettings,
          selectedModelsByProject: { [PROJECT]: 'anthropic/personal' },
        },
        projectPath: PROJECT,
        projectProviders: undefined,
        projectDefaultModel: 'google/shared',
        isModelAvailable: Effect.die('a named model reads no default'),
      }),
    )

    expect(Exit.isSuccess(exit) ? exit.value.profile.modelId : exit).toBe('openai/named')
  })
})

describe("Pi's catalog decides which defaults are available", () => {
  function catalog(models: readonly { readonly id: string; readonly available: boolean }[]) {
    return fromPartial<ProviderServiceShape>({
      getAll: () =>
        Effect.succeed(
          models.length === 0 ? [] : [fromPartial<ProviderCapabilities>({ id: 'openai', models })],
        ),
    })
  }

  it('reports only the models the catalog marks available', async () => {
    const isAvailable = await Effect.runPromise(
      projectModelAvailability(
        catalog([
          { id: 'openai/ready', available: true },
          { id: 'openai/signed-out', available: false },
        ]),
        PROJECT,
      ),
    )

    expect([isAvailable('openai/ready'), isAvailable('openai/signed-out')]).toEqual([true, false])
  })

  it('treats an empty catalog as proving nothing, so every default stands', async () => {
    const isAvailable = await Effect.runPromise(projectModelAvailability(catalog([]), PROJECT))

    expect(isAvailable('anthropic/personal')).toBe(true)
  })
})
