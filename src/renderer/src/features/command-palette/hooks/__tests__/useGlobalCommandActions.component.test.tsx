import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { SessionDetail } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, renderHook, waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { isSessionSummaryPanelVisible, useSessionSummaryUIStore } from '@/features/session-summary'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useUIStore } from '@/shell/ui-store'

/*
 * Only the preload and the router are replaced: the chat, session, preference, UI and Session
 * Summary stores and the project, session and terminal hooks are the real ones, so each case
 * asserts what the app ends up showing or holding.
 */
const SESSION_ID = SessionId('session-1')
const MODEL = SupportedModelId('openai/gpt-5')

const ipc = vi.hoisted(() => ({
  compactSession: vi.fn(),
  getSessionDetail: vi.fn(),
  getSessionWorkspace: vi.fn(),
  selectProjectFolder: vi.fn(),
  updateSettings: vi.fn(),
  getSettings: vi.fn(),
  getProviderModels: vi.fn(),
  navigate: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    compactSession: ipc.compactSession,
    getSessionDetail: ipc.getSessionDetail,
    getSessionWorkspace: ipc.getSessionWorkspace,
    selectProjectFolder: ipc.selectProjectFolder,
    updateSettings: ipc.updateSettings,
    getSettings: ipc.getSettings,
    getProviderModels: ipc.getProviderModels,
  }),
}))
// The palette navigates the app route tree, which a hook test does not build.
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => ipc.navigate,
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location: { pathname: '/' } }),
}))

import { useGlobalCommandActions } from '../useGlobalCommandActions'

function session(title: string) {
  return fromPartial<SessionDetail>({
    id: SESSION_ID,
    title,
    projectPath: '/repo',
    executionModel: MODEL,
    messages: [],
  })
}

const initialChat = useChatStore.getInitialState()
const initialSessions = useSessionStore.getInitialState()
const initialPreferences = usePreferencesStore.getInitialState()
const initialProviders = useProviderStore.getInitialState()
const initialUI = useUIStore.getInitialState()
const initialSummary = useSessionSummaryUIStore.getInitialState()

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  ipc.compactSession.mockResolvedValue({
    status: 'compacted',
    result: { summary: 'summary', firstKeptEntryId: 'kept', tokensBefore: 42 },
  })
  ipc.getSessionDetail.mockResolvedValue(session('Compacted session'))
  ipc.getSessionWorkspace.mockResolvedValue(null)
  ipc.updateSettings.mockResolvedValue({ ok: true })
  usePreferencesStore.setState({
    settings: { ...DEFAULT_SETTINGS, projectPath: '/repo', selectedModel: MODEL },
  })
  useChatStore.setState({ activeSessionId: SESSION_ID, activeSession: session('Before') })
  useUIStore.setState({ commandSurface: 'commands' })
})

afterEach(async () => {
  // The view leaves the Session, so the next test starts with none shown.
  await useSessionStore.getState().showSessionWorkspace(null)
  useChatStore.setState(initialChat, true)
  useSessionStore.setState(initialSessions, true)
  usePreferencesStore.setState(initialPreferences, true)
  useProviderStore.setState(initialProviders, true)
  useUIStore.setState(initialUI, true)
  useSessionSummaryUIStore.setState(initialSummary, true)
})

const toast = () => useUIStore.getState().toastData

describe('useGlobalCommandActions', () => {
  it.each([
    ['settings', { to: '/settings' }],
    // ADR 0093: these left Settings and open as Sidebar pages.
    ['skills', { to: '/pages/$page', params: { page: 'skills' } }],
    ['waggle', { to: '/pages/$page', params: { page: 'waggle' } }],
    ['extensions', { to: '/pages/$page', params: { page: 'extensions' } }],
  ] as const)('opens %s where it lives', (target, location) => {
    const { result } = renderHook(() => useGlobalCommandActions())

    result.current.actions.navigateTo(target)

    expect(ipc.navigate).toHaveBeenCalledExactlyOnceWith(location)
  })

  it('re-reads the Session detail and workspace after compacting', async () => {
    // The chat route shows the Session: only the shown Session's workspace is read (issue 547).
    await useSessionStore.getState().showSessionWorkspace(SESSION_ID)
    ipc.getSessionWorkspace.mockClear()
    const { result } = renderHook(() => useGlobalCommandActions())

    await act(() => result.current.actions.compactSession())

    expect(ipc.compactSession).toHaveBeenCalledWith(SESSION_ID, MODEL)
    expect(useChatStore.getState().activeSession?.title).toBe('Compacted session')
    expect(ipc.getSessionWorkspace).toHaveBeenCalledWith(SESSION_ID, undefined, expect.anything())
    expect(toast()).toMatchObject({ message: 'Session compacted.', variant: 'success' })
  })

  it('shows the Host reason without Electron transport context when compaction is refused', async () => {
    ipc.compactSession.mockRejectedValue(
      new Error(
        "Error invoking remote method 'agent:compact-session': Error: Wait for the current run to finish before compacting.",
      ),
    )
    const { result } = renderHook(() => useGlobalCommandActions())

    await act(() => result.current.actions.compactSession())

    expect(toast()).toMatchObject({
      message: 'Wait for the current run to finish before compacting.',
      variant: 'error',
    })
    expect(useChatStore.getState().activeSession?.title).toBe('Before')
  })

  it.each([
    { status: 'nothing-to-compact', message: 'Nothing to compact (session too small)' },
    { status: 'already-compacted', message: 'Already compacted' },
  ] as const)('says $message as an outcome, not an error', async (outcome) => {
    ipc.compactSession.mockResolvedValue(outcome)
    const { result } = renderHook(() => useGlobalCommandActions())

    await act(() => result.current.actions.compactSession())

    expect(toast()).toMatchObject({ message: outcome.message, variant: 'neutral' })
    expect(useChatStore.getState().activeSession?.title).toBe('Before')
  })

  // #603: the window's catalog can show a provider signed out that Pi signed in since.
  it.each([
    { name: 'compacts once the catalog read again lists the model', listed: true },
    { name: 'refuses when the catalog read again still lacks the model', listed: false },
  ])('$name', async ({ listed }) => {
    const openai = (available: boolean) =>
      fromPartial<ProviderInfo>({
        provider: 'openai',
        displayName: 'OpenAI',
        auth: { configured: available },
        models: available ? [fromPartial({ id: MODEL, name: 'GPT-5', available: true })] : [],
      })
    useProviderStore.setState({ providerModels: [openai(false)], catalogHydrated: true })
    ipc.getSettings.mockResolvedValue(DEFAULT_SETTINGS)
    ipc.getProviderModels.mockResolvedValue([openai(listed)])
    const { result } = renderHook(() => useGlobalCommandActions())

    await act(() => result.current.actions.compactSession())

    expect(ipc.getProviderModels).toHaveBeenCalledTimes(1)
    expect(ipc.compactSession).toHaveBeenCalledTimes(listed ? 1 : 0)
    expect(toast()).toMatchObject(
      listed
        ? { message: 'Session compacted.', variant: 'success' }
        : { message: 'Select a model before compacting.', variant: 'error' },
    )
  })

  it('toggles the available active Session Summary from the command surface', () => {
    useSessionSummaryUIStore.getState().syncPanel('session-1', {
      available: true,
      autoHidden: false,
      rightSidebarOpen: false,
    })
    const { result } = renderHook(() => useGlobalCommandActions())

    act(() => result.current.actions.toggleSessionSummary())

    expect(
      isSessionSummaryPanelVisible(useSessionSummaryUIStore.getState().panels['session-1']),
    ).toBe(false)
    // The toggle leaves the command surface to the caller.
    expect(useUIStore.getState().commandSurface).toBe('commands')
  })

  // The saved project ('/repo' here) can still name the project the person left while the chat
  // route clears it for a Chat: the palette's New session, extension commands and their scope read it.
  it.each([
    [
      'an open Chat',
      {
        activeSessionId: SESSION_ID,
        activeSession: {
          ...session('Split the rent'),
          projectPath: null,
          chatFolderPath: '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001',
        },
      },
    ],
    [
      'a New chat draft',
      { activeSessionId: null, activeSession: null, draftSession: { projectPath: null } },
    ],
  ])('names no project in %s while the saved project lags', (_name, open) => {
    useChatStore.setState(open)
    const { result } = renderHook(() => useGlobalCommandActions())

    expect(result.current.projectPath).toBeNull()
  })

  it('explains why a draft session cannot open Session Summary', () => {
    const { result } = renderHook(() => useGlobalCommandActions())

    act(() => result.current.actions.toggleSessionSummary())

    expect(toast()).toMatchObject({
      message: 'Send the first message before opening Session Summary.',
      variant: 'error',
    })
  })

  // The palette fires selectProject with `void`, so a transient IPC failure in the folder pick
  // or the project-path write used to float as an unhandled renderer rejection (Sentry issue
  // OPENWAGGLE-6). The Session is not started, so nothing else runs.
  it.each([
    {
      step: 'project-path write',
      mode: 'new' as const,
      arrange: () => {
        ipc.selectProjectFolder.mockResolvedValue('/chosen-project')
        ipc.updateSettings.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:443'))
      },
    },
    {
      step: 'folder pick',
      mode: 'open' as const,
      arrange: () => {
        ipc.selectProjectFolder.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:443'))
      },
    },
  ])('settles a failed $step instead of floating its rejection', async ({ mode, arrange }) => {
    arrange()
    const { result } = renderHook(() => useGlobalCommandActions())

    await act(() => result.current.actions.selectProject(mode))

    await waitFor(() =>
      expect(toast()).toMatchObject({
        message: 'connect ECONNREFUSED 127.0.0.1:443',
        variant: 'error',
      }),
    )
    expect(useUIStore.getState().commandSurface).toBeNull()
    expect(usePreferencesStore.getState().settings.projectPath).toBe('/repo')
    expect(useChatStore.getState().draftSession).toBeNull()
    expect(ipc.navigate).not.toHaveBeenCalled()
  })
})
