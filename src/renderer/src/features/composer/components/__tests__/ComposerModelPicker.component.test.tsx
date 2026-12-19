import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBackgroundRunStore, useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { useUIStore } from '@/shell/ui-store'
import { ComposerHeader } from '../ComposerHeader'
import { ComposerModelPicker } from '../ComposerModelPicker'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({ ok: true }),
    getProviderModels: vi.fn().mockResolvedValue([]),
    setSessionModel: vi.fn().mockResolvedValue(undefined),
    getSessionDetail: vi.fn().mockResolvedValue(null),
    getDefaultThinkingLevel: vi.fn().mockResolvedValue('medium'),
    querySessionControl: vi.fn().mockRejectedValue(new Error('No Session Host in this test')),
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

function sessionDetail(id: SessionId, executionModel: SupportedModelId) {
  const detail: SessionDetail = {
    id,
    title: 'Model switch',
    projectPath: '/project',
    messages: [],
    createdAt: 1,
    updatedAt: 1,
    executionModel,
  }
  return detail
}

function openSession(id: SessionId, storedAfterRefresh: SupportedModelId) {
  vi.mocked(api.getSessionDetail).mockResolvedValue(sessionDetail(id, storedAfterRefresh))
  useChatStore.setState({
    activeSessionId: id,
    activeSession: sessionDetail(id, CURRENT_MODEL),
    sessionById: new Map([[id, sessionDetail(id, CURRENT_MODEL)]]),
  })
}

function renderComposerModelControls() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ComposerHeader
        attachments={fromPartial({
          attachments: [],
          pendingTextAttachmentChips: [],
          attachmentError: null,
        })}
        voiceError={null}
        onClearVoiceError={vi.fn()}
        onRetryVoice={null}
      />
      <ComposerModelPicker />
    </QueryClientProvider>,
  )
}

function pickNextModel() {
  fireEvent.click(screen.getByRole('button', { name: 'GPT 5' }))
  fireEvent.click(screen.getByRole('option', { name: 'Claude Sonnet' }))
}

describe('ComposerModelPicker for an existing Session', () => {
  beforeEach(() => {
    useChatStore.setState(useChatStore.getInitialState())
    useBackgroundRunStore.setState(useBackgroundRunStore.getInitialState())
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: {
        ...DEFAULT_SETTINGS,
        selectedModel: CURRENT_MODEL,
        enabledModels: [CURRENT_MODEL, NEXT_MODEL],
      },
      isLoaded: true,
    })
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: PROVIDER_MODELS,
    })
    vi.mocked(api.setSessionModel).mockReset().mockResolvedValue(undefined)
  })

  it('switches the model of an idle Session without changing the default for new Sessions', async () => {
    const sessionId = SessionId('session-switch-model')
    openSession(sessionId, NEXT_MODEL)
    renderComposerModelControls()

    expect(screen.getByRole('button', { name: 'GPT 5' })).not.toHaveAttribute('aria-disabled')
    pickNextModel()

    expect(useChatStore.getState().activeSession?.executionModel).toBe(NEXT_MODEL)
    expect(useChatStore.getState().sessionById.get(sessionId)?.executionModel).toBe(NEXT_MODEL)
    await waitFor(() => expect(api.setSessionModel).toHaveBeenCalledWith(sessionId, NEXT_MODEL))
    expect(await screen.findByRole('button', { name: 'Claude Sonnet' })).toBeInTheDocument()
    expect(usePreferencesStore.getState().settings.selectedModel).toBe(CURRENT_MODEL)
  })

  it("names a continued Session's model by its catalog name though it is not enabled", () => {
    usePreferencesStore.setState((state) => ({
      settings: { ...state.settings, enabledModels: [CURRENT_MODEL] },
    }))
    const sessionId = SessionId('session-from-pi-cli')
    const continued = sessionDetail(sessionId, NEXT_MODEL)
    useChatStore.setState({
      activeSessionId: sessionId,
      activeSession: continued,
      sessionById: new Map([[sessionId, continued]]),
    })
    renderComposerModelControls()

    expect(screen.getByRole('button', { name: 'Claude Sonnet' })).toBeInTheDocument()
  })

  it('locks the picker while a Run is active, since the Host refuses a model change then', () => {
    const sessionId = SessionId('session-mid-turn-model')
    openSession(sessionId, CURRENT_MODEL)
    useBackgroundRunStore.getState().addActiveRun(sessionId, CURRENT_MODEL)
    renderComposerModelControls()

    const trigger = screen.getByRole('button', { name: 'GPT 5' })
    expect(trigger).toHaveAttribute('aria-disabled', 'true')
    expect(trigger).toHaveAccessibleDescription('Available when the Run ends')
    fireEvent.click(trigger)
    expect(screen.queryByRole('option', { name: 'Claude Sonnet' })).not.toBeInTheDocument()
    expect(api.setSessionModel).not.toHaveBeenCalled()
  })

  it('closes an open list when a Run starts, so it does not reopen when the Run ends', () => {
    const sessionId = SessionId('session-run-starts')
    openSession(sessionId, CURRENT_MODEL)
    renderComposerModelControls()

    fireEvent.click(screen.getByRole('button', { name: 'GPT 5' }))
    expect(screen.getByRole('option', { name: 'Claude Sonnet' })).toBeInTheDocument()
    act(() => useBackgroundRunStore.getState().addActiveRun(sessionId, CURRENT_MODEL))
    expect(screen.queryByRole('option', { name: 'Claude Sonnet' })).not.toBeInTheDocument()
    act(() => useBackgroundRunStore.getState().removeActiveRun(sessionId))

    expect(screen.getByRole('button', { name: 'GPT 5' })).not.toHaveAttribute('aria-disabled')
    expect(screen.queryByRole('option', { name: 'Claude Sonnet' })).not.toBeInTheDocument()
  })

  it('rolls the pick back and says so when the Session Host refuses it during a Run', async () => {
    const sessionId = SessionId('session-refused-model')
    openSession(sessionId, CURRENT_MODEL)
    vi.mocked(api.setSessionModel).mockRejectedValueOnce(
      new Error('session_run_active: The Session model can change only while no Run is active.'),
    )
    renderComposerModelControls()

    pickNextModel()

    expect(await screen.findByRole('button', { name: 'GPT 5' })).toBeInTheDocument()
    expect(useUIStore.getState().toastData).toMatchObject({
      message: expect.stringContaining('only while no Run is active'),
      variant: 'error',
    })
  })

  it('rolls the pick back and says so when the Session Host rejects it', async () => {
    const sessionId = SessionId('session-rejected-model')
    openSession(sessionId, CURRENT_MODEL)
    vi.mocked(api.setSessionModel).mockRejectedValueOnce(new Error('Host unavailable'))
    renderComposerModelControls()

    pickNextModel()

    expect(await screen.findByRole('button', { name: 'GPT 5' })).toBeInTheDocument()
    expect(useChatStore.getState().activeSession?.executionModel).toBe(CURRENT_MODEL)
    expect(useUIStore.getState().toastData).toMatchObject({
      message: expect.stringContaining('Host unavailable'),
      variant: 'error',
    })
  })
})

describe('ComposerModelPicker with a virtual model', () => {
  const AUTO = SupportedModelId('router/auto')

  beforeEach(() => {
    useChatStore.setState(useChatStore.getInitialState())
    useBackgroundRunStore.setState(useBackgroundRunStore.getInitialState())
    usePreferencesStore.setState({
      ...usePreferencesStore.getInitialState(),
      settings: { ...DEFAULT_SETTINGS, selectedModel: AUTO, enabledModels: [AUTO] },
      isLoaded: true,
    })
    useProviderStore.setState({
      ...useProviderStore.getInitialState(),
      providerModels: [
        {
          provider: 'router',
          displayName: 'router',
          auth: AUTH,
          models: [
            {
              id: AUTO,
              modelId: 'auto',
              name: 'Auto',
              provider: 'router',
              available: true,
              availableThinkingLevels: ['low', 'high'],
              virtual: true,
            },
          ],
        },
        ...PROVIDER_MODELS,
      ],
    })
  })

  it('shows the physical model the virtual model routed the latest response to', () => {
    const sessionId = SessionId('session-virtual-model')
    const session = {
      ...sessionDetail(sessionId, AUTO),
      messages: [
        fromPartial<SessionDetail['messages'][number]>({ role: 'user', parts: [] }),
        fromPartial<SessionDetail['messages'][number]>({
          role: 'assistant',
          parts: [],
          model: CURRENT_MODEL,
          metadata: { selectedModel: AUTO },
        }),
      ],
    }
    useChatStore.setState({
      activeSessionId: sessionId,
      activeSession: session,
      sessionById: new Map([[sessionId, session]]),
    })
    renderComposerModelControls()

    expect(screen.getByRole('button', { name: 'Auto' })).toBeInTheDocument()
    expect(screen.getByText('→ GPT 5')).toHaveAttribute(
      'title',
      'Auto sent the latest request to GPT 5',
    )
  })

  it('shows no route right after switching to the virtual model, until it answers', () => {
    const sessionId = SessionId('session-just-switched')
    const session = {
      ...sessionDetail(sessionId, AUTO),
      messages: [
        fromPartial<SessionDetail['messages'][number]>({
          role: 'assistant',
          parts: [],
          model: CURRENT_MODEL,
          metadata: { selectedModel: CURRENT_MODEL },
        }),
      ],
    }
    useChatStore.setState({
      activeSessionId: sessionId,
      activeSession: session,
      sessionById: new Map([[sessionId, session]]),
    })
    renderComposerModelControls()

    expect(screen.getByRole('button', { name: 'Auto' })).toBeInTheDocument()
    expect(screen.queryByText(/^→/u)).not.toBeInTheDocument()
  })
})
