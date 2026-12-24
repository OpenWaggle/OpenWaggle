import { SessionId, SupportedModelId } from '@shared/types/brand'
import type { SessionSummary } from '@shared/types/session'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useProviderStore } from '@/features/providers/state'
import { useSessionStatusStore, useSessionStore } from '@/features/sessions/state'
import { usePreferencesStore } from '@/features/settings/state'
import { SIDEBAR_PAGE_IDS } from '@/shared/lib/sidebar-pages'
import { useUIStore } from '@/shell/ui-store'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
  resizeObservedTo,
} from '@/test-utils/delivering-resize-observer'
import { nextFrame } from '@/test-utils/next-frame'
import { Button } from '@/shared/ui/Button'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { usePinnedSessionsStore } from '../../state/pinned-sessions-store'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { DEFAULT_CHATS_HEIGHT_PX, DEFAULT_DETAILED_ROWS } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'

const { navigateMock, routerState } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  routerState: { pathname: '/' },
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouter: () => ({ state: { location: { pathname: routerState.pathname, search: {} } } }),
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: routerState.pathname } }),
}))

vi.mock('@/shell/useFullscreen', () => ({ useFullscreen: () => false }))
// Its figure reads the Host in a chunk of its own; PullRequestsFigure's tests cover it.
vi.mock('@/features/pull-requests', () => ({ PullRequestsSidebarFigure: () => null }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    getGitStatus: vi.fn(),
    onGitWorkingTreeChanged: () => () => {},
    listPinnedSessions: vi.fn(async () => []),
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
  usePinnedSessionsStore.setState({ pins: [], sortMode: 'manual' })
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
    detailedRows: DEFAULT_DETAILED_ROWS,
  })
  routerState.pathname = '/'
  navigateMock.mockReset()
}

const qa = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-qa="${name}"]`)]
const pageRowLabels = () => qa('sidebar-page-row').map((row) => row.textContent)
const sectionHeads = () =>
  qa('sidebar-section-head').map((head) => head.querySelector('span')?.textContent)
const resizeHandle = () => screen.getByRole('separator', { name: 'Resize Chats' })

describe('Sidebar sections (ADR 0093)', () => {
  beforeEach(resetStores)
  afterEach(() => vi.restoreAllMocks())

  it('puts the lockup and Hide sidebar in the title bar strip, and Hide sidebar hides it', () => {
    render(<Sidebar />)

    const strip = qa('sidebar-titlebar')[0]
    const hide = within(strip ?? document.body).getByRole('button', { name: 'Hide sidebar' })
    // The stylesheet picks the lockup's image per Appearance through this class (ADR 0105).
    expect(within(strip ?? document.body).getByRole('img', { name: 'OpenWaggle' })).toHaveClass(
      'brand-lockup',
    )
    expect(hide).toHaveAttribute('aria-expanded', 'true')
    expect(hide).toHaveAttribute('data-qa', 'sidebar-hide')
    // How the header's Show sidebar finds it, to hand focus back.
    expect(hide).toHaveAttribute('data-hide-sidebar')
    // Windows and Linux draw their own title bar, so the lockup starts at the edge.
    expect(strip).toHaveClass('drag-region', 'pl-3.5')

    fireEvent.click(hide)

    expect(useUIStore.getState().sidebarOpen).toBe(false)
  })

  it('moves focus from Hide sidebar to Show sidebar, which undoes the press', async () => {
    render(
      <>
        <Sidebar />
        <Button data-show-sidebar="">Show sidebar</Button>
      </>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Hide sidebar' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Show sidebar' })).toHaveFocus())
  })

  it('leaves the macOS window buttons their space in the strip', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Macintosh; Intel Mac OS X')
    render(<Sidebar />)
    expect(qa('sidebar-titlebar')[0]).toHaveClass('pl-20')
  })

  it('lists the first five pages in order and keeps the rest behind More', () => {
    render(<Sidebar />)

    expect(pageRowLabels()).toEqual([
      'Pull requests',
      'Scheduled tasks',
      'Memory',
      'Usage & Cost',
      'Archived items',
    ])
    fireEvent.click(screen.getByRole('button', { name: 'More pages, 5' }))

    const menu = screen.getByRole('menu', { name: 'More pages' })
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Skills', 'Agents', 'Extensions', 'MCP', 'Waggle Mode', 'Arrange pages…'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'MCP' }))

    expect(navigateMock).toHaveBeenCalledWith({ to: '/pages/$page', params: { page: 'mcp' } })
    expect(screen.queryByRole('menu', { name: 'More pages' })).toBeNull()
  })

  it('opens a page from its row and marks the open page’s row, and no Session’s, as current', () => {
    routerState.pathname = '/pages/memory'
    useChatStore.setState({ activeSessionId: SessionId('s-1') })
    render(<Sidebar />)

    const memory = screen.getByRole('button', { name: 'Memory' })
    expect(memory).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: 'Archived items' })).not.toHaveAttribute(
      'aria-current',
    )
    // The page fills the main area: the Session opened before it is not the current place.
    expect(document.querySelector('[data-qa="sidebar-session-row"][aria-current]')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Usage & Cost' }))
    expect(navigateMock).toHaveBeenCalledWith({ to: '/pages/$page', params: { page: 'usage' } })
  })

  it('follows the person’s page order', () => {
    useSidebarViewStore.getState().setPageOrder(['waggle', 'mcp'])
    render(<Sidebar />)

    expect(pageRowLabels()).toEqual([
      'Waggle Mode',
      'MCP',
      'Pull requests',
      'Scheduled tasks',
      'Memory',
    ])
  })

  it('folds Pages to its heading and remembers the fold', () => {
    render(<Sidebar />)

    const heading = screen.getByRole('button', { name: 'Pages' })
    expect(heading).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(heading)

    expect(qa('sidebar-page-row')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Pages' })).toHaveAttribute('aria-expanded', 'false')
    expect(useSidebarViewStore.getState().pagesFolded).toBe(true)
  })

  it('puts Projects before Chats by default and follows the saved order', () => {
    render(<Sidebar />)
    expect(sectionHeads()).toEqual(['Pages', 'Projects', 'Chats'])

    act(() => useSidebarViewStore.getState().setSectionOrder('chats-first'))

    expect(sectionHeads()).toEqual(['Pages', 'Chats', 'Projects'])
    expect(screen.getByRole('region', { name: 'Chats' }).nextElementSibling).toBe(resizeHandle())
  })

  it('has no Usage & Cost button in the footer, and puts the State strip above Settings when active', () => {
    useSessionStatusStore.setState({
      statuses: new Map([[SessionId('s-1'), 'working']]),
      completedAt: new Map(),
      lastVisitedAt: new Map(),
      phases: new Map(),
    })
    render(<Sidebar />)

    expect(qa('sidebar-usage-cost')).toHaveLength(0)
    expect(qa('sidebar-state-strip')[0]?.nextElementSibling).toContainElement(
      qa('sidebar-settings')[0] ?? null,
    )
  })
})

describe('the Chats resize handle', () => {
  beforeEach(resetStores)

  it('above Chats, ArrowUp makes Chats a row taller and ArrowDown a row shorter', () => {
    render(<Sidebar />)

    expect(resizeHandle()).toHaveAttribute('aria-valuenow', String(DEFAULT_CHATS_HEIGHT_PX))
    fireEvent.keyDown(resizeHandle(), { key: 'ArrowUp' })
    expect(useSidebarViewStore.getState().chatsHeightPx).toBe(DEFAULT_CHATS_HEIGHT_PX + 32)
    fireEvent.keyDown(resizeHandle(), { key: 'ArrowDown' })
    fireEvent.keyDown(resizeHandle(), { key: 'ArrowDown' })
    expect(useSidebarViewStore.getState().chatsHeightPx).toBe(DEFAULT_CHATS_HEIGHT_PX - 32)
  })

  it('steps by a two-line row while Chats has Detailed rows', () => {
    useSidebarViewStore.getState().toggleDetailedRows('chats')
    render(<Sidebar />)

    fireEvent.keyDown(resizeHandle(), { key: 'ArrowUp' })
    expect(useSidebarViewStore.getState().chatsHeightPx).toBe(DEFAULT_CHATS_HEIGHT_PX + 50)
    expect(resizeHandle()).toHaveAttribute('aria-valuemin', '100')
  })

  it('below Chats, ArrowDown makes Chats taller', () => {
    useSidebarViewStore.getState().setSectionOrder('chats-first')
    render(<Sidebar />)

    fireEvent.keyDown(resizeHandle(), { key: 'ArrowDown' })
    expect(useSidebarViewStore.getState().chatsHeightPx).toBe(DEFAULT_CHATS_HEIGHT_PX + 32)
  })

  it('stops at two rows', () => {
    useSidebarViewStore.getState().setChatsHeightPx(80)
    render(<Sidebar />)

    fireEvent.keyDown(resizeHandle(), { key: 'ArrowDown' })
    fireEvent.keyDown(resizeHandle(), { key: 'ArrowDown' })

    expect(useSidebarViewStore.getState().chatsHeightPx).toBe(64)
    expect(resizeHandle()).toHaveAttribute('aria-valuemin', '64')
  })

  it('bounds the Chats list by the height the person set, at the height its rows draw', () => {
    useSidebarViewStore.getState().setChatsHeightPx(150)
    const { unmount } = render(<Sidebar />)

    const list = () => within(screen.getByRole('region', { name: 'Chats' })).getByRole('list')
    // One one-line Chat is 32px, under the 150px the person allowed.
    expect(list().parentElement).toHaveStyle({ maxHeight: '32px' })
    unmount()

    // With Detailed rows it is a two-line row, 50px.
    useSidebarViewStore.getState().toggleDetailedRows('chats')
    render(<Sidebar />)
    expect(list().parentElement).toHaveStyle({ maxHeight: '50px' })
  })
})

describe('the short-window rule, measured', () => {
  beforeEach(resetStores)

  afterEach(() => {
    vi.unstubAllGlobals()
    forgetResizeObservers()
  })

  it('moves page rows into More as the sidebar shrinks, and gives them back as it grows', async () => {
    vi.stubGlobal('ResizeObserver', deliveringResizeObserver(1000))
    render(<Sidebar />)
    await nextFrame()
    expect(qa('sidebar-page-row')).toHaveLength(5)

    // Pages 26 + 3 × 28, Chats 26 + 32 + 6, Projects at its minimum 26 + 5 × 30: 350px, so
    // 2 rows and More fit in 360px and a third row (378px) does not.
    await act(async () => resizeObservedTo(360))
    expect(pageRowLabels()).toEqual(['Pull requests', 'Scheduled tasks'])
    expect(screen.getByRole('button', { name: 'More pages, 8' })).toBeInTheDocument()

    // More alone needs 294px.
    await act(async () => resizeObservedTo(280))
    expect(qa('sidebar-page-row')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Pages' })).toHaveAttribute('aria-expanded', 'false')
    // The fold was for space: the person's own choice is untouched.
    expect(useSidebarViewStore.getState().pagesFolded).toBe(false)

    await act(async () => resizeObservedTo(1000))
    expect(qa('sidebar-page-row')).toHaveLength(5)
  })
})
