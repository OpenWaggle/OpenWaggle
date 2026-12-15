import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, screen, within } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { type Mock, vi } from 'vitest'
import { useFirstRunStore } from '@/features/onboarding/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings'
import { createRendererQueryClient } from '@/queries/query-client'
import { ENV_ANTHROPIC, NOT_CONNECTED } from '@/test-utils/first-run-fixtures'
import { type MemoryRouterRenderResult, renderInMemoryRouter } from '@/test-utils/memory-router'
import { installModalDialogStub } from '@/test-utils/modal-dialog'
import { WelcomeScreen } from '../WelcomeScreen'

/*
 * The Welcome screen of a new profile with its first-run dialog. A test file mocks
 * `@/shared/lib/ipc` with `preloadApi(apiMock)`, where `apiMock` holds `FirstRunApiMock`'s
 * methods, and calls `resetFirstRun(apiMock)` before each test.
 */

export interface FirstRunApiMock {
  readonly detectOllama: Mock
  readonly connectOllama: Mock
  readonly prepareSampleProject: Mock
  readonly setEnabledModels: Mock
  readonly getProviderModels: Mock
  readonly getAuthAccountInfos: Mock
  readonly startOAuth: Mock
  readonly getUsageStatisticsHeardFromQuestion: Mock
  readonly answerUsageStatisticsHeardFrom: Mock
}

export const DIALOG = 'Welcome to OpenWaggle'
export const HEARD_FROM = 'How did you hear about OpenWaggle?'
export const SAMPLE_PATH = '/data/openwaggle/sample-projects/openwaggle-sample'

export function showProviders(providerModels: readonly ProviderInfo[]) {
  act(() => {
    useProviderStore.setState({
      providerModels: [...providerModels],
      baseProviderModels: [...providerModels],
      isLoading: false,
      catalogHydrated: true,
    })
  })
}

export function showSessions(count: number, loaded = true) {
  const sessions = Array.from({ length: count }, (_, index) =>
    fromPartial<SessionSummary>({ id: SessionId(`session-${index}`) }),
  )
  act(() => {
    useSessionStore.setState({ sessions, archivedSessions: [], sessionCatalogLoaded: loaded })
  })
}

/** The model a key Pi found on the machine gets, already enabled. */
export function enableEnvironmentModel() {
  showProviders([ENV_ANTHROPIC])
  usePreferencesStore.setState({
    settings: {
      ...usePreferencesStore.getState().settings,
      enabledModels: [SupportedModelId('anthropic/claude-sonnet-5-5')],
    },
  })
  useFirstRunStore.setState({ autoEnabledProviders: ['anthropic'] })
}

/** The rendered Welcome screen, with the callbacks the dialog calls. */
export interface WelcomeRender extends MemoryRouterRenderResult {
  readonly onSelectProjectPath: Mock
  readonly onSendPrompt: Mock
  readonly onOpenProject: Mock
}

export async function renderWelcome(
  projectPath: string | null = null,
  recentProjects: readonly string[] = [],
) {
  const onSelectProjectPath = vi.fn()
  const onSendPrompt = vi.fn(() => Promise.resolve())
  const onOpenProject = vi.fn()
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={createRendererQueryClient()}>
      <WelcomeScreen
        projectPath={projectPath}
        hasProject={projectPath !== null}
        recentProjects={recentProjects}
        onOpenProject={onOpenProject}
        onSelectProjectPath={onSelectProjectPath}
        onSendPrompt={onSendPrompt}
      />
    </QueryClientProvider>,
  )
  const rendered: WelcomeRender = { ...view, onSelectProjectPath, onSendPrompt, onOpenProject }
  return rendered
}

/**
 * The dialog's lazy chunk imports the Settings view, whose first import can outlast a test's own
 * timeout on a slow runner; it is imported once before the tests, so each lazy load is quick.
 */
export const SETTINGS_VIEW_IMPORT_TIMEOUT_MS = 60_000

/** The first-run dialog, once its lazily loaded code has rendered. */
export function dialog() {
  return screen.findByRole('dialog', { name: DIALOG })
}

/** The page the dialog shows, by its numbered title. */
export async function pageTitle() {
  return within(await dialog()).getByText(/^\d\. /u).textContent
}

/** A new profile with nothing connected and statistics on, before each test. */
export function resetFirstRun(apiMock: FirstRunApiMock) {
  vi.clearAllMocks()
  installModalDialogStub()
  apiMock.detectOllama.mockResolvedValue({ running: false, models: [] })
  apiMock.setEnabledModels.mockResolvedValue(undefined)
  apiMock.getUsageStatisticsHeardFromQuestion.mockResolvedValue('ask')
  apiMock.answerUsageStatisticsHeardFrom.mockResolvedValue(undefined)
  apiMock.getAuthAccountInfos.mockResolvedValue({})
  useFirstRunStore.setState({ status: 'open', autoEnabledProviders: [] })
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, usageStatisticsEnabled: true, enabledModels: [] },
  })
  showProviders(NOT_CONNECTED)
  showSessions(0)
}
