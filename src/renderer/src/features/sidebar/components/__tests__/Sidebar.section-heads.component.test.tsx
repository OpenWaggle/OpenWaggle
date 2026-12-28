import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { SIDEBAR_PAGE_IDS } from '@/shared/lib/sidebar-pages'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { DEFAULT_CHATS_HEIGHT_PX, DEFAULT_DETAILED_ROWS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouter: () => ({ state: { location: { pathname: '/', search: {} } } }),
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: '/' } }),
}))

vi.mock('@/shell/useFullscreen', () => ({ useFullscreen: () => false }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getGitStatus: vi.fn(),
    onGitWorkingTreeChanged: () => () => {},
    // The pin the stores start with, so a read of the pins after a render keeps it.
    listPinnedSessions: vi.fn(async () => [{ sessionId: 's-2', pinnedAt: 1, sortKey: 'i' }]),
    querySessionControl: vi.fn(async () => ({
      contractVersion: 2,
      requestId: 'interrupted-count',
      outcome: { operation: 'list', sessions: [], totalCount: 0 },
    })),
  }),
}))

const PROJECT = '/repo/alpha'
const SESSIONS = [
  { id: SessionId('s-1'), title: 'Project work', projectPath: PROJECT, createdAt: 1, updatedAt: 2 },
  { id: SessionId('s-2'), title: 'Pinned work', projectPath: PROJECT, createdAt: 2, updatedAt: 3 },
  {
    id: SessionId('c-1'),
    title: 'A chat',
    projectPath: null,
    chatFolderPath: '/home/.openwaggle/chats/a-chat',
    createdAt: 3,
    updatedAt: 4,
  },
] satisfies SessionSummary[]

function resetStores() {
  usePreferencesStore.setState({
    ...usePreferencesStore.getInitialState(),
    settings: {
      ...DEFAULT_SETTINGS,
      projectPath: PROJECT,
      selectedModel: SupportedModelId('openai/gpt-5'),
      recentProjects: [PROJECT],
    },
    isLoaded: true,
  })
  useProviderStore.setState({
    ...useProviderStore.getInitialState(),
    baseProviderModels: [],
    providerModels: [],
  })
  useChatStore.setState({
    sessions: SESSIONS,
    sessionById: new Map(),
    missingSessionIds: new Set(),
    draftSession: null,
    activeSessionId: null,
    activeSession: null,
    error: null,
  })
  useSessionStore.setState({
    ...useSessionStore.getInitialState(),
    sessions: SESSIONS,
    activeSessionTree: null,
    activeWorkspace: null,
    draftBranch: null,
  })
  useSessionStatusStore.setState({
    statuses: new Map(),
    completedAt: new Map(),
    lastVisitedAt: new Map(),
    phases: new Map(),
  })
  useUIStore.setState({ ...useUIStore.getInitialState(), sidebarOpen: true })
  usePinnedSessionsStore.setState({
    pins: [{ sessionId: SessionId('s-2'), pinnedAt: 1, sortKey: 'i' }],
    sortMode: 'manual',
  })
  useSidebarFilterStore.setState(useSidebarFilterStore.getInitialState())
  useSidebarViewStore.setState({
    sessionSortMode: 'recent',
    projectExpandedByPath: {},
    sectionOrder: 'projects-first',
    chatsHeightPx: DEFAULT_CHATS_HEIGHT_PX,
    pageOrder: SIDEBAR_PAGE_IDS,
    pagesFolded: false,
    projectsFolded: false,
    chatsFolded: false,
    rowDensity: { pinned: 'oneline', projects: 'oneline', chats: 'oneline' },
    detailedRows: DEFAULT_DETAILED_ROWS,
  })
  navigateMock.mockReset()
  window.localStorage.clear()
}

const region = (name: string) => screen.getByRole('region', { name })
const button = (name: string) => screen.getByRole('button', { name })
/** How many rows of a section draw their second line. */
const twoLineRows = (name: string) =>
  region(name).querySelectorAll('[data-qa="sidebar-row-line2"]').length
const sectionHeads = () =>
  [...document.querySelectorAll('[data-qa="sidebar-section-head"]')].map(
    (head) => head.querySelector('span')?.textContent,
  )
const menuItems = (menu: HTMLElement) =>
  [...menu.querySelectorAll('[role^="menuitem"]')].map((item) => [
    item.getAttribute('role'),
    item.textContent,
  ])

describe('Sidebar section headings (ADR 0093, decisions 14 to 23)', () => {
  beforeEach(resetStores)

  it('shows every heading control at rest, with no hover or focus', () => {
    render(<Sidebar />)

    for (const actions of document.querySelectorAll('[data-qa="sidebar-section-head-actions"]')) {
      expect(actions.className).not.toMatch(/opacity-0/)
    }
    const controls = (name: string) =>
      within(region(name))
        .getAllByRole('button')
        // The heading's fold button comes first; the controls sit beside it.
        .filter((control) => control.dataset.qa !== 'sidebar-section-fold')
        .slice(0, 3)
        .map((control) => control.getAttribute('aria-label'))
    expect(controls('Projects')).toEqual([
      'Row display options in Projects',
      'Open project folder',
      'Projects options',
    ])
    expect(controls('Chats')).toEqual(['Row display options in Chats', 'New chat', 'Chats options'])
    expect(controls('Pinned sessions').slice(0, 2)).toEqual([
      'Row display options in Pinned',
      'Pinned options',
    ])
  })

  it('changes row density for its own section only via the Display popover, and remembers it', async () => {
    render(<Sidebar />)
    expect([twoLineRows('Pinned sessions'), twoLineRows('Projects'), twoLineRows('Chats')]).toEqual(
      [0, 0, 0],
    )

    await userEvent.click(button('Row display options in Projects'))
    await userEvent.click(await screen.findByRole('button', { name: '3-Zone' }))
    await userEvent.keyboard('{Escape}')
    expect(useSidebarViewStore.getState().rowDensity).toEqual({
      pinned: 'oneline',
      projects: 'card',
      chats: 'oneline',
    })

    await userEvent.click(button('Row display options in Chats'))
    await userEvent.click(await screen.findByRole('button', { name: 'Compact' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(button('Row display options in Pinned'))
    await userEvent.click(await screen.findByRole('button', { name: '3-Zone' }))
    await userEvent.keyboard('{Escape}')

    await waitFor(() => {
      const stored: unknown = JSON.parse(
        window.localStorage.getItem('openwaggle:sidebar-view:v1') ?? '{}',
      )
      expect(stored).toMatchObject({
        state: {
          rowDensity: { pinned: 'card', projects: 'card', chats: 'compact' },
        },
      })
    })
  })

  it('holds the Projects sort and the order item in Projects options', async () => {
    render(<Sidebar />)
    await userEvent.click(button('Projects options'))

    const menu = screen.getByRole('menu', { name: 'Projects options' })
    expect(menuItems(menu)).toEqual([
      ['menuitemradio', 'Date'],
      ['menuitemradio', 'Name'],
      ['menuitemradio', 'Newest first'],
      ['menuitemradio', 'Oldest first'],
      ['menuitem', 'Move below Chats'],
    ])
    // A separator between the two sort groups, and one before the order item.
    const separators = within(menu).getAllByRole('separator')
    expect(separators).toHaveLength(2)
    expect(separators[1]?.nextElementSibling).toBe(
      within(menu).getByRole('menuitem', { name: 'Move below Chats' }),
    )
    // A sort pick keeps the menu open, as before.
    await userEvent.click(within(menu).getByRole('menuitemradio', { name: 'Name' }))
    expect(screen.getByRole('menu', { name: 'Projects options' })).toBeInTheDocument()
    expect(useSidebarViewStore.getState().sessionSortMode).toBe('name')
  })

  it('holds only the order item in Chats options, and the Pinned sort in Pinned options', async () => {
    render(<Sidebar />)
    await userEvent.click(button('Chats options'))
    expect(menuItems(screen.getByRole('menu', { name: 'Chats options' }))).toEqual([
      ['menuitem', 'Move above Projects'],
    ])
    await userEvent.keyboard('{Escape}')

    await userEvent.click(button('Pinned options'))
    const pinned = screen.getByRole('menu', { name: 'Pinned options' })
    expect(menuItems(pinned)).toEqual([
      ['menuitemradio', 'Manual'],
      ['menuitemradio', 'Recent'],
      ['menuitemradio', 'Oldest'],
      ['menuitemradio', 'Name (A->Z)'],
    ])
    await userEvent.click(within(pinned).getByRole('menuitemradio', { name: 'Oldest' }))
    expect(screen.queryByRole('menu', { name: 'Pinned options' })).toBeNull()
    expect(usePinnedSessionsStore.getState().sortMode).toBe('oldest')
  })

  it('swaps the sections from either heading and gives focus back to the moved menu button', async () => {
    render(<Sidebar />)
    expect(sectionHeads()).toEqual(['Pages', 'Pinned', 'Projects', 'Chats'])

    await userEvent.click(button('Projects options'))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move below Chats' }))

    expect(screen.queryByRole('menu', { name: 'Projects options' })).toBeNull()
    expect(sectionHeads()).toEqual(['Pages', 'Pinned', 'Chats', 'Projects'])
    expect(useSidebarViewStore.getState().sectionOrder).toBe('chats-first')
    await waitFor(() => expect(button('Projects options')).toHaveFocus())

    await userEvent.click(button('Chats options'))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move below Projects' }))

    expect(sectionHeads()).toEqual(['Pages', 'Pinned', 'Projects', 'Chats'])
    expect(useSidebarViewStore.getState().sectionOrder).toBe('projects-first')
    await waitFor(() => expect(button('Chats options')).toHaveFocus())
  })

  it('opens a new Chat from the Chats heading, as the New chat row does', () => {
    render(<Sidebar />)

    fireEvent.click(within(region('Chats')).getByRole('button', { name: 'New chat' }))

    expect(useChatStore.getState().draftSession).toEqual(
      expect.objectContaining({ projectPath: null }),
    )
    expect(navigateMock).toHaveBeenCalledWith({ to: '/' })
  })

  it('sizes Pinned in rows of the height it draws', () => {
    const { unmount } = render(<Sidebar />)
    const pinnedList = () => within(region('Pinned sessions')).getByRole('list').parentElement
    // One pin: a one-line row is 30px.
    expect(pinnedList()).toHaveStyle({ maxHeight: '30px' })
    unmount()

    useSidebarViewStore.getState().setRowDensity('pinned', 'compact')
    const { unmount: unmountCompact } = render(<Sidebar />)
    expect(pinnedList()).toHaveStyle({ maxHeight: '52px' })
    unmountCompact()

    useSidebarViewStore.getState().setRowDensity('pinned', 'card')
    render(<Sidebar />)
    expect(pinnedList()).toHaveStyle({ maxHeight: '68px' })
  })

  it('toggles quick row display preferences and navigates to Settings › Appearance from the Display popover', async () => {
    render(<Sidebar />)

    await userEvent.click(button('Row display options in Projects'))
    const autoFoldSwitch = await screen.findByRole('switch', { name: 'Auto-fold quiet idle' })
    expect(autoFoldSwitch).toHaveAttribute('aria-checked', 'true')

    await userEvent.click(autoFoldSwitch)
    expect(useSidebarViewStore.getState().rowDisplayPrefs.autoFoldQuietIdle).toBe(false)

    await userEvent.click(screen.getByRole('button', { name: 'All options in Settings' }))
    expect(navigateMock).toHaveBeenCalledWith({
      to: '/settings/$tab',
      params: { tab: 'appearance' },
    })
  })

  it('labels a pinned projectless Chat as "Chat" when Pinned spans projects and chats', () => {
    usePinnedSessionsStore.setState({
      pins: [
        { sessionId: SessionId('s-2'), pinnedAt: 1, sortKey: 'i' },
        { sessionId: SessionId('c-1'), pinnedAt: 2, sortKey: 'j' },
      ],
      pinsLoaded: true,
      sortMode: 'manual',
    })
    useSidebarViewStore.getState().setRowDensity('pinned', 'card')
    useSidebarViewStore.getState().setRowDisplayPref('autoFoldQuietIdle', false)

    render(<Sidebar />)

    expect(within(region('Pinned sessions')).getByText('alpha')).toBeInTheDocument()
    expect(within(region('Pinned sessions')).getAllByText('Chat').length).toBeGreaterThanOrEqual(2)
  })
})
