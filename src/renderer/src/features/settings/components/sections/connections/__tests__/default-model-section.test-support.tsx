import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { ProjectPreferencesPayload } from '@shared/types/openwaggle-api-project'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { type Mock, vi } from 'vitest'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { DefaultModelSection } from '../DefaultModelSection'

/** The preload calls the section makes; each test file mocks `@/shared/lib/ipc` with them. */
export type DefaultModelSectionApi = Record<
  | 'updateSettings'
  | 'getSettings'
  | 'getProjectPreferences'
  | 'setProjectPreferences'
  | 'selectProjectFolder'
  | 'getProviderModels',
  Mock
>

export const OPUS = SupportedModelId('anthropic/claude-opus')
export const MINI = SupportedModelId('openai/gpt-mini')
export const SIGNED_OUT = SupportedModelId('google/gemini')
/** A model only one project's own extension adds. */
export const EXTENSION_MODEL = SupportedModelId('team-gateway/coder')

export function provider(
  name: string,
  displayName: string,
  models: readonly { readonly id: SupportedModelId; readonly name: string }[],
) {
  return {
    provider: name,
    displayName,
    auth: {
      configured: true,
      source: 'api-key',
      apiKeyConfigured: true,
      apiKeySource: 'api-key',
      oauthConnected: false,
      supportsApiKey: true,
      supportsOAuth: false,
    },
    models: models.map((model) => ({
      id: model.id,
      modelId: model.id.split('/')[1] ?? model.id,
      name: model.name,
      provider: name,
      available: true,
      availableThinkingLevels: [],
    })),
  } satisfies ProviderInfo
}

/** Each project's file-side settings, as `project-config:get-preferences` returns them. */
export const projectFiles = new Map<string, ProjectPreferencesPayload>()
/** Each project's own available catalog, as `providers:get-models` returns it. */
export const projectCatalogs = new Map<string, ProviderInfo[]>()

export function renderSection(settings: Partial<typeof DEFAULT_SETTINGS> = {}) {
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      selectedModel: MINI,
      enabledModels: [OPUS, MINI],
      ...settings,
    },
    isLoaded: true,
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DefaultModelSection />
    </QueryClientProvider>,
  )
}

export function row(projectPath: string) {
  return screen.getByRole('row', { name: new RegExp(projectPath) })
}

/** Clears the mocks and loads the open project's catalog: Claude Opus and GPT Mini. */
export function resetDefaultModelSection(apiMock: DefaultModelSectionApi) {
  vi.clearAllMocks()
  projectFiles.clear()
  projectCatalogs.clear()
  apiMock.getProviderModels.mockImplementation((path: string) =>
    // Unless a test says otherwise, a project's catalog is the open project's.
    Promise.resolve(projectCatalogs.get(path) ?? useProviderStore.getState().providerModels),
  )
  apiMock.updateSettings.mockResolvedValue({ ok: true })
  apiMock.getProjectPreferences.mockImplementation((path: string) =>
    Promise.resolve(projectFiles.get(path) ?? null),
  )
  apiMock.setProjectPreferences.mockImplementation((path: string) => Promise.resolve(path))
  apiMock.getSettings.mockResolvedValue(DEFAULT_SETTINGS)
  useProviderStore.setState({
    ...useProviderStore.getInitialState(),
    providerModels: [
      provider('anthropic', 'Anthropic', [{ id: OPUS, name: 'Claude Opus' }]),
      provider('openai', 'OpenAI', [{ id: MINI, name: 'GPT Mini' }]),
    ],
  })
}
