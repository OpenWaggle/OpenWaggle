import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { Sidebar } from '../Sidebar'
import { SidebarChatsResizeHandle } from '../SidebarChatsResizeHandle'
import { resetSearchStores, session } from './Sidebar.search.test-utils'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ state: { location: { pathname: '/', search: {} } } }),
  useRouterState: (options: {
    readonly select: (state: { readonly location: { readonly pathname: string } }) => string
  }) => options.select({ location: { pathname: '/' } }),
}))

vi.mock('@/shell/useFullscreen', () => ({ useFullscreen: () => false }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(
    (await import('./Sidebar.search.test-utils')).searchHostApi(),
  ),
}))

function handle(heightPx: number, minPx: number, onResize: (heightPx: number) => void = () => {}) {
  render(
    <SidebarChatsResizeHandle
      order="projects-first"
      heightPx={heightPx}
      minPx={minPx}
      maxPx={320}
      rowPx={32}
      onResize={onResize}
    />,
  )
  return screen.getByRole('separator', { name: 'Resize Chats' })
}

// The search fixture's Sessions all have a project, so Chats starts empty.
beforeEach(resetSearchStores)

describe('the Chats resize handle', () => {
  it('says its height in rows, which is what the pixels mean', () => {
    expect(handle(160, 64)).toHaveAttribute('aria-valuetext', '5 rows')
  })

  it('says one row in the singular', () => {
    expect(handle(32, 32)).toHaveAttribute('aria-valuetext', '1 row')
  })

  // The maintainer could not find the edge while its line showed only on hover.
  it('draws its line at rest and marks it while a drag is under way', () => {
    const onResize = vi.fn()
    const separator = handle(160, 64, onResize)
    separator.setPointerCapture = vi.fn()
    separator.hasPointerCapture = () => true
    separator.releasePointerCapture = vi.fn()

    expect(separator).toHaveClass('before:bg-border-light')
    expect(separator).not.toHaveAttribute('data-dragging')
    fireEvent.pointerDown(separator, { button: 0, clientY: 100, pointerId: 1 })
    expect(separator).toHaveAttribute('data-dragging')
    // Projects first: the edge is above Chats, so dragging it up a row grows Chats a row.
    fireEvent.pointerMove(separator, { clientY: 68, pointerId: 1 })
    expect(onResize).toHaveBeenLastCalledWith(192)
    fireEvent.pointerUp(separator, { pointerId: 1 })
    expect(separator).not.toHaveAttribute('data-dragging')
  })

  it('is not drawn while there is no Chat, whose section is only its heading', () => {
    render(<Sidebar />)

    expect(screen.getByRole('region', { name: 'Chats' })).toBeInTheDocument()
    expect(screen.queryByRole('separator', { name: 'Resize Chats' })).toBeNull()
  })

  it('is drawn once there is a Chat', () => {
    const chat = {
      ...session('a-chat', 'A chat', null, 70),
      chatFolderPath: '/home/.openwaggle/chats/a-chat',
    }
    useChatStore.setState((state) => ({ sessions: [...state.sessions, chat] }))
    useSessionStore.setState((state) => ({ sessions: [...state.sessions, chat] }))
    render(<Sidebar />)

    expect(screen.getByRole('separator', { name: 'Resize Chats' })).toBeInTheDocument()
  })
})
