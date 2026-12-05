import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { ComposerModelPicker } from '../ComposerModelPicker'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    updateSettings: vi.fn(),
  },
}))

const CURRENT_MODEL = SupportedModelId('openai/gpt-5')
const NEXT_MODEL = SupportedModelId('anthropic/claude-sonnet-4-5')
const AUTH = {
  configured: true,
  source: 'api-key',
  apiKeyConfigured: true,
  apiKeySource: 'api-key',
  oauthConnected: false,
  supportsApiKey: true,
  supportsOAuth: true,
} satisfies ProviderInfo['auth']

const PROVIDER_MODELS: ProviderInfo[] = [
  {
    provider: 'openai',
    displayName: 'OpenAI',
    auth: AUTH,
    models: [
      {
        id: CURRENT_MODEL,
        modelId: 'gpt-5',
        name: 'GPT 5',
        provider: 'openai',
        available: true,
        availableThinkingLevels: ['off', 'low', 'medium', 'high'],
      },
    ],
  },
  {
    provider: 'anthropic',
    displayName: 'Anthropic',
    auth: AUTH,
    models: [
      {
        id: NEXT_MODEL,
        modelId: 'claude-sonnet-4-5',
        name: 'Claude Sonnet',
        provider: 'anthropic',
        available: true,
        availableThinkingLevels: ['off', 'low', 'medium', 'high'],
      },
    ],
  },
]

describe('ComposerModelPicker with no Session open', () => {
  beforeEach(() => {
    useChatStore.setState(useChatStore.getInitialState())
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: {
        ...DEFAULT_SETTINGS,
        projectPath: '/repo',
        selectedModel: CURRENT_MODEL,
        enabledModels: [CURRENT_MODEL, NEXT_MODEL],
      },
      isLoaded: true,
    })
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: PROVIDER_MODELS,
    })
    vi.mocked(api.updateSettings).mockClear().mockResolvedValue({ ok: true })
  })

  // ADR 0074: a composer pick used to overwrite the app-wide and project defaults.
  it('picks the model for the upcoming Session only, never a default', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ComposerModelPicker />
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'GPT 5' }))
    fireEvent.click(screen.getByRole('option', { name: 'Claude Sonnet' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Claude Sonnet' })).toBeInTheDocument(),
    )
    expect(useChatStore.getState().draftSession).toMatchObject({
      projectPath: '/repo',
      selectedModel: NEXT_MODEL,
    })
    expect(usePreferencesStore.getState().settings.selectedModel).toBe(CURRENT_MODEL)
    expect(api.updateSettings).not.toHaveBeenCalled()
  })
})

describe("ComposerModelPicker on a new Session's default", () => {
  function renderDraft(settings: Partial<typeof DEFAULT_SETTINGS>) {
    useChatStore.setState({
      ...useChatStore.getInitialState(),
      draftSession: { projectPath: '/repo' },
    })
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: {
        ...DEFAULT_SETTINGS,
        projectPath: '/repo',
        selectedModel: CURRENT_MODEL,
        enabledModels: [CURRENT_MODEL, NEXT_MODEL],
        ...settings,
      },
      isLoaded: true,
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ComposerModelPicker />
      </QueryClientProvider>,
    )
  }

  beforeEach(() => {
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: PROVIDER_MODELS,
    })
  })

  it("shows the project's personal default, which the Session Host will start on", () => {
    renderDraft({ selectedModelsByProject: { '/repo': NEXT_MODEL } })

    expect(screen.getByRole('button', { name: 'Claude Sonnet' })).toBeInTheDocument()
  })

  it('shows the shared default when Pi does not report the personal one available', () => {
    useProviderStore.setState({ projectSharedDefaultModel: NEXT_MODEL })
    renderDraft({ selectedModelsByProject: { '/repo': 'openai/not-signed-in' } })

    expect(screen.getByRole('button', { name: 'Claude Sonnet' })).toBeInTheDocument()
  })

  // A Chat has no project (ADR 0076), so the Host starts it on the app-wide default with every
  // provider. The saved project ('/repo') can still name the one the person left while the chat
  // route clears it.
  it("shows the app-wide default and every provider in a New chat draft, not the project's", () => {
    useProviderStore.setState({ projectSharedDefaultModel: NEXT_MODEL })
    renderDraft({
      selectedModelsByProject: { '/repo': NEXT_MODEL },
      providerRestrictionsByPath: { '/repo': { openai: false } },
    })
    act(() => useChatStore.getState().startDraftChat())

    fireEvent.click(screen.getByRole('button', { name: 'GPT 5' }))
    expect(screen.getByRole('option', { name: 'GPT 5' })).toBeInTheDocument()
  })

  // The Settings In use column says "No model available" here; the composer asks for a model.
  it('asks for a model when nothing resolves, never showing a blank name', () => {
    renderDraft({ selectedModel: SupportedModelId(''), enabledModels: [] })

    expect(screen.getByRole('button', { name: 'Select model' })).toBeInTheDocument()
  })
})
