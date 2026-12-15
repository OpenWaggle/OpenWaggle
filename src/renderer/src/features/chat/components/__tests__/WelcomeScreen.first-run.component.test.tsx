import { SessionId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogProvider } from '@/test-utils/first-run-fixtures'
import { renderInMemoryRouter } from '@/test-utils/memory-router'

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    detectOllama: vi.fn(),
    connectOllama: vi.fn(),
    prepareSampleProject: vi.fn(),
    setEnabledModels: vi.fn(),
    getProviderModels: vi.fn(),
    getAuthAccountInfos: vi.fn(),
    startOAuth: vi.fn(),
    getUsageStatisticsHeardFromQuestion: vi.fn(),
    answerUsageStatisticsHeardFrom: vi.fn(),
  },
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))

import { useFirstRunStore } from '@/features/onboarding/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings'
import { createRendererQueryClient } from '@/queries/query-client'
import { WelcomeScreen } from '../WelcomeScreen'

const CHECKLIST = 'Get to your first reply'
const SAMPLE_PATH = '/data/openwaggle/sample-projects/openwaggle-sample'

const NOT_CONNECTED: ProviderInfo[] = [
  catalogProvider({ provider: 'openai', displayName: 'OpenAI', models: ['gpt-6'] }),
  catalogProvider({
    provider: 'anthropic',
    displayName: 'Anthropic',
    models: ['claude-sonnet-5-5'],
    supportsOAuth: true,
    apiKeyManagementUrl: 'https://console.anthropic.com/settings/keys',
  }),
  catalogProvider({
    provider: 'github-copilot',
    displayName: 'GitHub Copilot',
    models: ['gpt-6'],
    supportsOAuth: true,
  }),
  catalogProvider({
    provider: 'google',
    displayName: 'Google',
    models: ['gemini-pro-latest'],
    apiKeyManagementUrl: 'https://aistudio.google.com/apikey',
  }),
]

const ENV_ANTHROPIC = catalogProvider({
  provider: 'anthropic',
  displayName: 'Anthropic',
  source: 'environment-or-custom',
  models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
  supportsOAuth: true,
})

function showProviders(providerModels: readonly ProviderInfo[]) {
  act(() => {
    useProviderStore.setState({
      providerModels: [...providerModels],
      baseProviderModels: [...providerModels],
      isLoading: false,
    })
  })
}

function showSessions(count: number, loaded = true) {
  const sessions = Array.from({ length: count }, (_, index) =>
    fromPartial<SessionSummary>({ id: SessionId(`session-${index}`) }),
  )
  act(() => {
    useSessionStore.setState({ sessions, archivedSessions: [], sessionCatalogLoaded: loaded })
  })
}

async function renderWelcome(projectPath: string | null = null) {
  const onSelectProjectPath = vi.fn()
  const onSendPrompt = vi.fn(() => Promise.resolve())
  const onOpenProject = vi.fn()
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <WelcomeScreen
        projectPath={projectPath}
        hasProject={projectPath !== null}
        recentProjects={[]}
        onOpenProject={onOpenProject}
        onSelectProjectPath={onSelectProjectPath}
        onSendPrompt={onSendPrompt}
      />
    </QueryClientProvider>,
  )
  return { ...view, onSelectProjectPath, onSendPrompt, onOpenProject }
}

/**
 * The card's lazy chunk imports the Settings view, whose first import can outlast a test's own
 * timeout on a slow runner; it is imported once before the tests, so each lazy load is quick.
 */
const SETTINGS_VIEW_IMPORT_TIMEOUT_MS = 60_000

/** The checklist's card, once its lazily loaded code has rendered. */
function checklist() {
  return screen.findByRole('region', { name: CHECKLIST })
}

describe('WelcomeScreen first-run checklist', () => {
  beforeAll(async () => {
    await import('@/features/settings/components')
  }, SETTINGS_VIEW_IMPORT_TIMEOUT_MS)

  beforeEach(() => {
    vi.clearAllMocks()
    apiMock.detectOllama.mockResolvedValue({ running: false, models: [] })
    apiMock.setEnabledModels.mockResolvedValue(undefined)
    apiMock.getUsageStatisticsHeardFromQuestion.mockResolvedValue('ask')
    apiMock.getAuthAccountInfos.mockResolvedValue({})
    useFirstRunStore.setState({ status: 'open', autoEnabledProviders: [] })
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS, usageStatisticsEnabled: true, enabledModels: [] },
    })
    showProviders(NOT_CONNECTED)
    showSessions(0)
  })

  it('offers subscription sign-in first, then an API key with a link to get one, beside the heard-from question', async () => {
    await renderWelcome()

    const card = await checklist()
    const headings = within(card)
      .getAllByRole('heading', { level: 4 })
      .map((heading) => heading.textContent)
    expect(headings).toEqual([
      'Connect a model provider',
      'Sign in with a subscription you already have',
      'Or use an API key',
      'Choose where to work',
      'Send your first prompt',
    ])
    // Anthropic's subscription comes before GitHub Copilot's, as ordered for first runs.
    const toggles = within(card).getAllByRole('switch')
    expect(toggles.map((toggle) => toggle.getAttribute('aria-label'))).toEqual([
      'Connect Anthropic',
      'Connect GitHub Copilot',
    ])
    expect(within(card).getByRole('link', { name: 'Get a Google API key' })).toHaveAttribute(
      'href',
      'https://aistudio.google.com/apikey',
    )
    // OpenAI has no key page in this catalog, so it is not offered here.
    expect(within(card).queryByRole('button', { name: 'Paste a OpenAI API key' })).toBeNull()
    expect(within(card).getByRole('button', { name: 'Send this prompt' })).toBeDisabled()
    expect(
      await screen.findByRole('region', { name: 'How did you hear about OpenWaggle?' }),
    ).toBeInTheDocument()
  })

  it('starts the same sign-in as Settings from a subscription row', async () => {
    apiMock.startOAuth.mockResolvedValue(undefined)
    await renderWelcome()

    fireEvent.click(within(await checklist()).getByRole('switch', { name: 'Connect Anthropic' }))

    await waitFor(() => expect(apiMock.startOAuth).toHaveBeenCalledWith('anthropic'))
  })

  it('enables a full-size model of a key Pi found on the machine, once, and marks the step done', async () => {
    await renderWelcome()

    showProviders([ENV_ANTHROPIC])

    await waitFor(() =>
      expect(apiMock.setEnabledModels).toHaveBeenCalledExactlyOnceWith([
        'anthropic/claude-sonnet-5-5',
      ]),
    )
    expect(
      await within(await checklist()).findByText('Using claude-sonnet-5-5 from Anthropic'),
    ).toBeInTheDocument()
    expect(
      within(await checklist()).getByRole('button', { name: 'Send this prompt' }),
    ).toBeEnabled()

    // A model the person later turns off is never turned on again.
    act(() => {
      usePreferencesStore.setState({
        settings: { ...usePreferencesStore.getState().settings, enabledModels: [] },
      })
    })
    expect(
      await within(await checklist()).findByText(/none of its models is enabled/u),
    ).toBeInTheDocument()
    expect(apiMock.setEnabledModels).toHaveBeenCalledOnce()
  })

  it('tries a failed model write again the next time the Welcome screen shows', async () => {
    apiMock.setEnabledModels.mockRejectedValueOnce(new Error('settings are read-only'))
    const { unmount } = await renderWelcome()
    showProviders([ENV_ANTHROPIC])
    await waitFor(() => expect(apiMock.setEnabledModels).toHaveBeenCalledOnce())
    expect(useFirstRunStore.getState().autoEnabledProviders).toEqual([])
    unmount()

    await renderWelcome()

    await waitFor(() => expect(apiMock.setEnabledModels).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(useFirstRunStore.getState().autoEnabledProviders).toEqual(['anthropic']),
    )
  })

  it('connects a running Ollama in one click and reads the catalog again', async () => {
    apiMock.detectOllama.mockResolvedValue({ running: true, models: ['qwen2.5-coder:7b'] })
    apiMock.connectOllama.mockResolvedValue({ outcome: 'connected' })
    apiMock.getProviderModels.mockResolvedValue(NOT_CONNECTED)
    await renderWelcome()

    expect(await screen.findByText(/is running with 1 model/u)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Connect Ollama' }))

    await waitFor(() => expect(apiMock.connectOllama).toHaveBeenCalledOnce())
    await waitFor(() => expect(apiMock.getProviderModels).toHaveBeenCalled())
  })

  it('says why Ollama could not be connected', async () => {
    apiMock.detectOllama.mockResolvedValue({ running: true, models: ['phi4'] })
    apiMock.connectOllama.mockResolvedValue({
      outcome: 'failed',
      message: '/home/ada/.pi/agent/models.json is not a JSON object. Add Ollama to it by hand.',
    })
    await renderWelcome()

    fireEvent.click(await screen.findByRole('button', { name: 'Connect Ollama' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/not a JSON object/u)
    expect(apiMock.getProviderModels).not.toHaveBeenCalled()
  })

  it('says what to check when models.json already has an Ollama entry Pi cannot use', async () => {
    apiMock.detectOllama.mockResolvedValue({ running: true, models: ['phi4'] })
    apiMock.connectOllama.mockResolvedValue({ outcome: 'already-configured' })
    apiMock.getProviderModels.mockResolvedValue(NOT_CONNECTED)
    await renderWelcome()

    fireEvent.click(await screen.findByRole('button', { name: 'Connect Ollama' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/already has an Ollama entry/u)
    expect(apiMock.getProviderModels).not.toHaveBeenCalled()
  })

  it('opens the sample project, then suggests the prompt written for it', async () => {
    apiMock.prepareSampleProject.mockResolvedValue(SAMPLE_PATH)
    const { onSelectProjectPath, unmount } = await renderWelcome()

    fireEvent.click(
      within(await checklist()).getByRole('button', { name: 'Try the sample project' }),
    )

    await waitFor(() => expect(onSelectProjectPath).toHaveBeenCalledExactlyOnceWith(SAMPLE_PATH))
    unmount()

    usePreferencesStore.setState({
      settings: { ...usePreferencesStore.getState().settings, enabledModels: [] },
    })
    showProviders([ENV_ANTHROPIC])
    const { onSendPrompt } = await renderWelcome(SAMPLE_PATH)
    expect(within(await checklist()).getByText('The sample project')).toBeInTheDocument()
    const send = within(await checklist()).getByRole('button', { name: 'Send this prompt' })
    await waitFor(() => expect(send).toBeEnabled())
    fireEvent.click(send)

    expect(onSendPrompt).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('find and fix the bug in src/cart.js'),
    )
  })

  it('says when the sample project could not be written', async () => {
    apiMock.prepareSampleProject.mockRejectedValue(
      new Error("Error invoking remote method 'first-run:prepare-sample-project': EACCES"),
    )
    const { onSelectProjectPath } = await renderWelcome()

    fireEvent.click(
      within(await checklist()).getByRole('button', { name: 'Try the sample project' }),
    )

    expect(await within(await checklist()).findByRole('alert')).toHaveTextContent('EACCES')
    expect(onSelectProjectPath).not.toHaveBeenCalled()
  })

  it('hides for good when the person hides it', async () => {
    await renderWelcome()

    fireEvent.click(
      within(await checklist()).getByRole('button', { name: 'Hide the setup checklist' }),
    )

    expect(screen.queryByRole('region', { name: CHECKLIST })).toBeNull()
    expect(useFirstRunStore.getState().status).toBe('done')
  })

  it('waits for the Session catalog and never shows in a profile that has Sessions', async () => {
    showSessions(0, false)
    await renderWelcome()
    expect(screen.queryByRole('region', { name: CHECKLIST })).toBeNull()

    showSessions(2)

    await waitFor(() => expect(useFirstRunStore.getState().status).toBe('done'))
    showSessions(0)
    expect(screen.queryByRole('region', { name: CHECKLIST })).toBeNull()
  })
})
