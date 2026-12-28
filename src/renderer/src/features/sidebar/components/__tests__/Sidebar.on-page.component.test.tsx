import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'
import { QUIET, resetSearchStores } from './Sidebar.search.test-utils'

const { navigateMock, routerState, archiveSession } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  routerState: { pathname: '/' },
  archiveSession: vi.fn(async () => undefined),
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigateMock,
  useRouter: () => ({ state: { location: { pathname: routerState.pathname, search: {} } } }),
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: routerState.pathname } }),
}))

vi.mock('@/shell/useFullscreen', () => ({ useFullscreen: () => false }))
vi.mock('@/shell/workspace-panel-cleanup', () => ({
  archiveWorkspaceOwner: async () => undefined,
  deleteWorkspaceOwner: async () => undefined,
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    ...(await import('./Sidebar.search.test-utils')).searchHostApi(),
    archiveSession,
    listSessions: async () => [],
  }),
}))

/** The reader opened Quiet session, then `pathname`; the chat store still names the Session. */
function archiveTheSessionLeftAt(pathname: string) {
  routerState.pathname = pathname
  useChatStore.setState({ activeSessionId: QUIET.id })
  render(<Sidebar />)
  const row = document.querySelector(`[data-session-id="${String(QUIET.id)}"]`)
  if (row === null) throw new Error('The Session has no row in the sections.')
  fireEvent.contextMenu(row)
  fireEvent.click(screen.getByText('Archive session'))
}

beforeEach(() => {
  resetSearchStores()
  navigateMock.mockReset()
  archiveSession.mockClear()
})

describe('the sidebar beside a Sidebar page (ADR 0093)', () => {
  it('archives the Session the reader left for the page and stays on the page', async () => {
    archiveTheSessionLeftAt('/pages/memory')

    await waitFor(() => expect(useChatStore.getState().activeSessionId).toBeNull())
    expect(archiveSession).toHaveBeenCalledWith(QUIET.id)
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('moves a reader who is viewing the Session to its neighbour', async () => {
    archiveTheSessionLeftAt(`/sessions/${String(QUIET.id)}`)

    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith(
        expect.objectContaining({ to: '/sessions/$sessionId' }),
      ),
    )
  })

  it('does not mark a draft as the current place while the page is open', () => {
    routerState.pathname = '/pages/memory'
    useChatStore.setState({ draftSession: { projectPath: null } })
    render(<Sidebar />)

    expect(screen.getByRole('button', { name: 'Draft chat' })).not.toHaveAttribute('aria-current')
  })
})

describe('a draft row', () => {
  it('is one line saying Draft, the height of the rows around it', () => {
    routerState.pathname = '/'
    useSidebarViewStore.getState().setRowDensity('chats', 'oneline')
    useChatStore.setState({ draftSession: { projectPath: null } })
    render(<Sidebar />)

    const draft = screen.getByRole('button', { name: 'Draft chat' })
    expect(draft).toHaveAttribute('aria-current', 'true')
    expect(draft).toHaveTextContent('New chatDraft')
    expect(draft).not.toHaveTextContent('unsaved')
    expect(draft).not.toHaveClass('min-h-11')
  })

  it('shows unsaved status on a compact draft card when Chats uses compact density', () => {
    routerState.pathname = '/'
    useSidebarViewStore.getState().setRowDensity('chats', 'compact')
    useChatStore.setState({ draftSession: { projectPath: null } })
    render(<Sidebar />)

    const draft = screen.getByRole('button', { name: 'Draft chat' })
    expect(draft).toHaveAttribute('aria-current', 'true')
    expect(draft).toHaveTextContent('New chat')
    expect(draft).toHaveTextContent('unsaved')
  })
})
