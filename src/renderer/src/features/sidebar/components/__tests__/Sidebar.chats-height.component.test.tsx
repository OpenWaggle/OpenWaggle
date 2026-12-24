import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { DEFAULT_CHATS_HEIGHT_PX } from '../../state/sidebar-view-fields'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'
import { resetSidebarStores, resizeHandle } from './sidebar-sections.test-utils'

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

function resetStores() {
  resetSidebarStores()
  routerState.pathname = '/'
  navigateMock.mockReset()
}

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
