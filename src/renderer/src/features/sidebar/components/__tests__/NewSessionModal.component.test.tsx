import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProjectCloneStore } from '@/features/repository-clone/state'
import { useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { NewSessionModal } from '../NewSessionModal'

const { apiMock, navigateMock } = vi.hoisted(() => ({
  apiMock: {
    beginProjectRemoval: vi.fn(),
    getGitStatus: vi.fn(),
    getSettings: vi.fn(),
    listActiveRuns: vi.fn(),
    listGitBranches: vi.fn(),
    listProjectUse: vi.fn(),
    listSessionCatalogPage: vi.fn(),
    openPath: vi.fn(),
    querySessionControl: vi.fn(),
    removeProjectModel: vi.fn(),
    selectProjectFolder: vi.fn(),
    showConfirm: vi.fn(),
    updateSettings: vi.fn(),
  },
  navigateMock: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouter: () => ({ state: { location: { pathname: '/' } } }),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))

const ACTIVE_PROJECT = '/repo/active'
const EMPTY_PROJECT = '/repo/empty-project'
const ADDED_PROJECT = '/repo/brand-new'

function resetStores() {
  const sessions: SessionSummary[] = [
    {
      id: SessionId('s-1'),
      title: 'Existing session',
      projectPath: ACTIVE_PROJECT,
      createdAt: 1,
      updatedAt: 2,
    },
  ]
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: ACTIVE_PROJECT,
      selectedModel: SupportedModelId('openai/gpt-5'),
      recentProjects: [ACTIVE_PROJECT, EMPTY_PROJECT],
    },
    isLoaded: true,
  })
  useChatStore.setState({
    sessions,
    sessionById: new Map(),
    missingSessionIds: new Set(),
    draftSession: null,
    activeSessionId: SessionId('s-1'),
    activeSession: null,
    error: null,
  })
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    sessions,
    activeSessionTree: null,
    activeWorkspace: null,
    draftBranch: null,
  })
  usePinnedSessionsStore.setState({ pins: [], sortMode: 'manual' })
  useSidebarViewStore.setState({ projectsFolded: true, projectExpandedByPath: {} })
  useUIStore.setState({ ...useUIStore.getInitialState(), newSessionModalOpen: true })
  navigateMock.mockReset()
}

describe('NewSessionModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMock.beginProjectRemoval.mockResolvedValue(undefined)
    apiMock.getGitStatus.mockResolvedValue(null)
    apiMock.getSettings.mockResolvedValue({
      ...DEFAULT_SETTINGS,
      projectPath: ACTIVE_PROJECT,
      recentProjects: [ACTIVE_PROJECT, EMPTY_PROJECT],
    })
    apiMock.listActiveRuns.mockResolvedValue([])
    apiMock.listGitBranches.mockResolvedValue({ ok: true, branches: [] })
    apiMock.listProjectUse.mockResolvedValue([])
    apiMock.listSessionCatalogPage.mockResolvedValue({ sessions: [], nextCursor: null })
    apiMock.openPath.mockResolvedValue(undefined)
    apiMock.querySessionControl.mockResolvedValue({
      contractVersion: 2,
      requestId: 'list-req',
      outcome: { operation: 'list', sessions: [], totalCount: 0 },
    })
    apiMock.removeProjectModel.mockResolvedValue(undefined)
    apiMock.selectProjectFolder.mockResolvedValue(ADDED_PROJECT)
    apiMock.showConfirm.mockResolvedValue(false)
    apiMock.updateSettings.mockResolvedValue({ ok: true })
    resetStores()
  })

  it('lists No project (New chat) and every known project including hidden 0-session ones', () => {
    render(<NewSessionModal />)

    expect(screen.getByText('No project (New chat)')).toBeInTheDocument()
    expect(screen.getByText('active')).toBeInTheDocument()
    expect(screen.getByText('empty-project')).toBeInTheDocument()
    expect(screen.getByText('0 sessions')).toBeInTheDocument()
  })

  it('filters projects and starts a draft in a hidden 0-session project on Enter', async () => {
    render(<NewSessionModal />)

    const input = screen.getByRole('combobox', { name: 'Choose a project for the new session' })
    fireEvent.change(input, { target: { value: 'empty' } })

    expect(screen.queryByText('No project (New chat)')).toBeNull()
    expect(screen.queryByText('active')).toBeNull()
    expect(screen.getByText('empty-project')).toBeInTheDocument()

    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(useUIStore.getState().newSessionModalOpen).toBe(false)
      expect(useChatStore.getState().draftSession).toEqual({ projectPath: EMPTY_PROJECT })
      expect(useSidebarViewStore.getState().projectsFolded).toBe(false)
      expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
    })
  })

  it('starts a new Chat from No project (New chat)', () => {
    render(<NewSessionModal />)

    fireEvent.click(screen.getByText('No project (New chat)'))

    expect(useUIStore.getState().newSessionModalOpen).toBe(false)
    expect(useChatStore.getState().draftSession).toEqual({ projectPath: null })
    expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
  })

  it('manages a hidden 0-session project inline (Open in Finder and Rename)', async () => {
    render(<NewSessionModal />)

    fireEvent.click(screen.getByRole('button', { name: 'Project actions for empty-project' }))
    const actionsBar = screen.getByRole('button', { name: 'Open in Finder' }).parentElement
    expect(actionsBar).not.toBeNull()

    fireEvent.click(
      within(actionsBar ?? document.body).getByRole('button', { name: 'Open in Finder' }),
    )
    await waitFor(() => expect(apiMock.openPath).toHaveBeenCalledWith(EMPTY_PROJECT))

    fireEvent.click(screen.getByRole('button', { name: 'Project actions for empty-project' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }))

    const renameInput = screen.getByRole('textbox', { name: 'Project name' })
    fireEvent.change(renameInput, { target: { value: 'Renamed Empty' } })
    fireEvent.keyDown(renameInput, { key: 'Enter' })

    await waitFor(() =>
      expect(apiMock.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          projectDisplayNames: expect.objectContaining({ [EMPTY_PROJECT]: 'Renamed Empty' }),
        }),
      ),
    )
  })

  it('adds a project folder from the footer action and opens a draft in it', async () => {
    render(<NewSessionModal />)

    fireEvent.click(screen.getByRole('button', { name: 'Add project folder…' }))

    await waitFor(() => {
      expect(apiMock.selectProjectFolder).toHaveBeenCalledOnce()
      expect(useUIStore.getState().newSessionModalOpen).toBe(false)
      expect(useChatStore.getState().draftSession).toEqual({ projectPath: ADDED_PROJECT })
    })
  })

  it('opens the Clone a repository dialog from the footer and closes the picker', () => {
    useProjectCloneStore.getState().resetForTests()
    render(<NewSessionModal />)

    fireEvent.click(screen.getByRole('button', { name: 'Clone a repository…' }))

    expect(useProjectCloneStore.getState().dialogOpen).toBe(true)
    expect(useUIStore.getState().newSessionModalOpen).toBe(false)
    useProjectCloneStore.getState().resetForTests()
  })

  it('navigates with ArrowDown/ArrowUp, closes the inline drawer on Escape without closing the modal, and hides 0 sessions when more pages exist', () => {
    useSessionStore.setState({ sessionsNextCursor: 'page-2' })
    render(<NewSessionModal />)

    // Never claim "0 sessions" when older catalog pages are not loaded yet.
    expect(screen.queryByText('0 sessions')).toBeNull()

    const input = screen.getByRole('combobox', { name: 'Choose a project for the new session' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('empty-project')

    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('active')

    // Open inline drawer, press Escape from inside the row -> closes drawer and returns focus to input.
    const actionsTrigger = screen.getByRole('button', { name: 'Project actions for empty-project' })
    fireEvent.click(actionsTrigger)
    expect(screen.getByRole('button', { name: 'Mute' })).toBeInTheDocument()

    fireEvent.keyDown(screen.getByRole('button', { name: 'Mute' }), { key: 'Escape' })
    expect(screen.queryByRole('button', { name: 'Mute' })).toBeNull()
    expect(useUIStore.getState().newSessionModalOpen).toBe(true)
    expect(input).toHaveFocus()
  })

  it('supports Mute and Remove from the inline project drawer', async () => {
    apiMock.showConfirm.mockResolvedValue(true)
    render(<NewSessionModal />)

    fireEvent.click(screen.getByRole('button', { name: 'Project actions for empty-project' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }))
    await waitFor(() =>
      expect(apiMock.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          desktopNotifications: expect.objectContaining({
            mutedProjectPaths: expect.arrayContaining([EMPTY_PROJECT]),
          }),
        }),
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Project actions for empty-project' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove…' }))
    await waitFor(() => {
      expect(apiMock.showConfirm).toHaveBeenCalledOnce()
      expect(apiMock.beginProjectRemoval).toHaveBeenCalledWith(EMPTY_PROJECT)
      expect(usePreferencesStore.getState().settings.recentProjects).not.toContain(EMPTY_PROJECT)
    })
  })

  it('lists the most used project first, even ahead of the open one', async () => {
    apiMock.listProjectUse.mockResolvedValue([
      { projectPath: EMPTY_PROJECT, sessionCount: 2, lastSessionAt: 5 },
    ])
    render(<NewSessionModal />)

    await waitFor(() => {
      const rows = screen.getAllByRole('group').map((row) => row.getAttribute('aria-label'))
      expect(rows).toEqual(['empty-project', 'active'])
    })
  })

  it('stars a project into Favorites above Projects, and unstars it from its drawer', async () => {
    render(<NewSessionModal />)
    expect(screen.queryByText(/^Favorites/)).toBeNull()

    // A stand-in Host that keeps each write: a toggle reads the favorites back from it.
    const hostSettings = await apiMock.getSettings()
    apiMock.updateSettings.mockImplementation((patch: Partial<Settings>) => {
      apiMock.getSettings.mockResolvedValue({ ...hostSettings, ...patch })
      return Promise.resolve({ ok: true })
    })

    fireEvent.click(screen.getByRole('button', { name: 'Add empty-project to favorites' }))

    await waitFor(() => {
      expect(apiMock.updateSettings).toHaveBeenCalledWith({ favoriteProjects: [EMPTY_PROJECT] })
      expect(screen.getByText('Favorites (1)')).toBeInTheDocument()
    })
    expect(screen.getByText('Projects (1)')).toBeInTheDocument()
    expect(screen.getAllByRole('group').map((row) => row.getAttribute('aria-label'))).toEqual([
      'empty-project',
      'active',
    ])
    expect(
      screen.getByRole('button', { name: 'Remove empty-project from favorites' }),
    ).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Project actions for empty-project' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove from favorites' }))

    await waitFor(() => {
      expect(apiMock.updateSettings).toHaveBeenLastCalledWith({ favoriteProjects: [] })
      expect(screen.queryByText(/^Favorites/)).toBeNull()
    })
  })
})
