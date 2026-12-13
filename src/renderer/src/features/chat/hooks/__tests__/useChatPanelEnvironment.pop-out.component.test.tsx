import { SessionId, SupportedModelId } from '@shared/types/brand'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useComposerStore } from '@/features/composer/state'
import { installPopOutStoreGuard } from '@/features/session-pop-out/lib'
import { usePreferencesStore } from '@/features/settings/state'
import { renderInMemoryRouter } from '@/test-utils/memory-router'
import { useChatPanelEnvironment } from '../useChatPanelEnvironment'

const SESSION = SessionId('popped-out')

const ipc = vi.hoisted(() => ({
  openInMainWindow: vi.fn(async () => undefined),
  selectProjectFolder: vi.fn(async () => '/picked/project'),
  updateSettings: vi.fn(async () => ({ ok: true })),
  getGitStatus: vi.fn(async () => null),
  listGitBranches: vi.fn(async () => ({ currentBranch: 'main', branches: [] })),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

const rendered: { environment: ReturnType<typeof useChatPanelEnvironment> | null } = {
  environment: null,
}
let removeGuard: () => void = () => undefined

function EnvironmentProbe() {
  const environment = useChatPanelEnvironment()
  useEffect(() => {
    rendered.environment = environment
  })
  return null
}

async function renderEnvironment() {
  const view = await renderInMemoryRouter(
    <QueryClientProvider client={new QueryClient()}>
      <EnvironmentProbe />
    </QueryClientProvider>,
    `/sessions/${SESSION}`,
  )
  const { environment } = rendered
  if (environment === null) throw new Error('The environment did not render')
  return { view, environment }
}

beforeEach(() => {
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: '/saved/project',
      selectedModel: SupportedModelId('openai/gpt-5.5'),
    },
    isLoaded: true,
  })
  useChatStore.setState({ activeSessionId: SESSION, draftSession: null })
  useComposerStore.setState(useComposerStore.getInitialState())
  useComposerStore.getState().setInput('my own draft')
  for (const mock of Object.values(ipc)) mock.mockClear()
  removeGuard = installPopOutStoreGuard(SESSION)
})

afterEach(() => removeGuard())

// A project picked in the pop-out starts a new session in the main window.
type Environment = ReturnType<typeof useChatPanelEnvironment>

it.each([
  [
    'picks a recent project',
    (env: Environment) => env.handleSelectProjectPath('/recent'),
    '/recent',
  ],
  ['opens a project folder', (env: Environment) => env.handleOpenProject(), '/picked/project'],
])(
  'asks the main window for a new session when the person %s, and changes nothing here',
  async (_name, pick, projectPath) => {
    const { view, environment: env } = await renderEnvironment()

    await act(() => pick(env))

    expect(ipc.openInMainWindow).toHaveBeenCalledExactlyOnceWith({
      kind: 'new-session',
      projectPath,
    })
    expect(ipc.updateSettings).not.toHaveBeenCalled()
    expect(usePreferencesStore.getState().settings.projectPath).toBe('/saved/project')
    expect(useChatStore.getState()).toMatchObject({ activeSessionId: SESSION, draftSession: null })
    expect(useComposerStore.getState().input).toBe('my own draft')
    expect(view.router.state.location.pathname).toBe(`/sessions/${SESSION}`)
  },
)
