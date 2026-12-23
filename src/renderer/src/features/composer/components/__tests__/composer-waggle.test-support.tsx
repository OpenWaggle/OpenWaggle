import {
  LineupId,
  ParallelWaggleGroupId,
  SupportedModelId,
  WagglePresetId,
} from '@shared/types/brand'
import type { AgentSendPayload } from '@shared/types/agent'
import type { ModelDisplayInfo, ProviderInfo } from '@shared/types/llm'
import type { Lineup } from '@shared/types/parallel-waggle'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import type { WagglePreset } from '@shared/types/waggle'
import { QueryClientProvider } from '@tanstack/react-query'
import type { AnyRouter } from '@tanstack/react-router'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { type Mock, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererQueryClient } from '@/queries/query-client'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { useComposerStore } from '../../state/composer-store'
import { Composer } from '../Composer'

export const OPUS = SupportedModelId('anthropic/opus')
export const SOL = SupportedModelId('openai/sol')
export const AUTO = SupportedModelId('pi/auto')

const AUTH = {
  configured: true,
  source: 'api-key',
  apiKeyConfigured: true,
  apiKeySource: 'api-key',
  oauthConnected: false,
  supportsApiKey: true,
  supportsOAuth: true,
} satisfies ProviderInfo['auth']

function model(id: SupportedModelId, name: string, provider: string, virtual = false) {
  const info: ModelDisplayInfo = {
    id,
    modelId: id.split('/')[1] ?? id,
    name,
    provider,
    available: true,
    availableThinkingLevels: ['off', 'low', 'medium', 'high'],
    ...(virtual ? { virtual: true } : {}),
  }
  return info
}

export const PROVIDER_MODELS: ProviderInfo[] = [
  {
    provider: 'anthropic',
    displayName: 'Anthropic',
    auth: AUTH,
    models: [model(OPUS, 'Opus 5.5', 'anthropic')],
  },
  {
    provider: 'openai',
    displayName: 'OpenAI',
    auth: AUTH,
    models: [model(SOL, 'GPT-6.1 Sol', 'openai')],
  },
  {
    provider: 'pi',
    displayName: 'Pi',
    auth: AUTH,
    models: [model(AUTO, 'Auto', 'pi', true)],
  },
]

export function pair(overrides: Partial<WagglePreset> = {}) {
  const base: WagglePreset = {
    id: WagglePresetId('code-review'),
    name: 'Code Review',
    description: '',
    config: {
      mode: 'sequential',
      agents: [
        { label: 'Architect', model: OPUS, roleDescription: 'Reviews design.', color: 'blue' },
        { label: 'Reviewer', model: SOL, roleDescription: 'Checks tests.', color: 'amber' },
      ],
      stop: { stopEarlyOnAgreement: true, maxTurns: 8 },
    },
    isBuiltIn: true,
    createdAt: 1,
    updatedAt: 1,
  }
  return { ...base, ...overrides }
}

export function lineup(overrides: Partial<Lineup> = {}) {
  const base: Lineup = {
    id: LineupId('fast-three'),
    name: 'Fast three',
    models: [
      { model: OPUS, thinkingLevel: 'high', attempts: 1 },
      { model: SOL, thinkingLevel: 'medium', attempts: 2 },
    ],
    createdAt: 1,
    updatedAt: 1,
  }
  return { ...base, ...overrides }
}

/** A composer for a new project session, with the catalog and project the Model Picker needs. */
export function resetComposerWaggleStores() {
  useComposerStore.setState(useComposerStore.getInitialState())
  useChatStore.setState(useChatStore.getInitialState())
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: '/repo',
      selectedModel: OPUS,
      enabledModels: [OPUS, SOL, AUTO],
    },
    isLoaded: true,
  })
  useProviderStore.setState({
    ...useProviderStore.getInitialState(),
    providerModels: PROVIDER_MODELS,
  })
}

interface RenderedComposer {
  readonly onSend: Mock<(payload: AgentSendPayload) => void>
  readonly onToast: Mock<(message: string) => void>
  readonly router: AnyRouter
}

export async function renderComposer() {
  const onSend = vi.fn<(payload: AgentSendPayload) => void>()
  const onToast = vi.fn<(message: string) => void>()
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <Composer
        onSend={onSend}
        onEnqueue={vi.fn()}
        onCancel={vi.fn()}
        isLoading={false}
        onToast={onToast}
        mode={{
          // The parent under the Router opens the group, as `ChatComposerStack` does.
          openParallelWaggleGroup: (groupId) =>
            void view.router.navigate({ to: '/parallel-waggle/$groupId', params: { groupId } }),
        }}
      />
    </QueryClientProvider>,
  )
  const rendered: RenderedComposer = { onSend, onToast, router: view.router }
  return rendered
}

/** Opens the Model Picker and takes one of its rows. */
export async function pickFromModelPicker(row: string) {
  const trigger = document.querySelector<HTMLElement>('[aria-haspopup="listbox"]')
  if (!trigger) throw new Error('no Model Picker')
  fireEvent.click(trigger)
  fireEvent.click(await screen.findByRole('option', { name: row }))
}

export function waggleBand() {
  return screen.getByTestId('composer-waggle-band')
}

/** Presses a button of the Waggle band, opening its popover. */
export function pressBandButton(name: string | RegExp) {
  fireEvent.click(within(waggleBand()).getByRole('button', { name }))
}

export function typeIntoComposer(text: string) {
  act(() => useComposerStore.getState().setInput(text))
}

/**
 * What jsdom lacks and the editor calls. Call it in `beforeAll` and call what it returns in
 * `afterAll`: a reused worker keeps jsdom's prototypes for the files it runs next.
 */
export function patchJsdomForComposer() {
  const asFound: [object, string, PropertyDescriptor | undefined][] = []
  for (const [prototype, key, value] of [
    [Range.prototype, 'getBoundingClientRect', () => new DOMRect()],
    [Element.prototype, 'scrollIntoView', () => undefined],
  ] as const) {
    asFound.push([prototype, key, Object.getOwnPropertyDescriptor(prototype, key)])
    Object.defineProperty(prototype, key, { configurable: true, writable: true, value })
  }
  return () => {
    for (const [prototype, key, descriptor] of asFound.splice(0)) {
      if (descriptor) Object.defineProperty(prototype, key, descriptor)
      else Reflect.deleteProperty(prototype, key)
    }
  }
}

export const PARALLEL_DEFAULTS = {
  workspace: 'separate-worktrees',
  autoFuse: false,
  fusionModel: null,
  fusionThinkingLevel: 'medium',
} as const

export function groupSummary() {
  return {
    id: ParallelWaggleGroupId('group-1'),
    title: 'Retry failed uploads',
    promptExcerpt: 'Retry failed uploads',
    projectPath: '/repo',
    baseRef: 'main',
    baseCommit: 'abc123',
    workspace: 'separate-worktrees',
    autoFuse: false,
    fusionModel: null,
    fusionThinkingLevel: 'medium',
    status: 'running',
    createdAt: 1,
    updatedAt: 1,
    members: [],
  } as const
}

export function sendButton() {
  return screen.getByRole('button', { name: 'Send message' })
}

export async function startParallel() {
  const view = await renderComposer()
  await pickFromModelPicker('Parallel Waggle')
  await screen.findByTestId('composer-waggle-band')
  return view
}

export async function addModel(name: string) {
  pressBandButton(/^Add( model)?$/)
  fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(name) }))
}
