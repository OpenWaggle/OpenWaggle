/**
 * Folding Projects and Chats from their headings (`docs/specs/sidebar-sections.md`, decision 24):
 * a folded Projects gives Chats the spare height and takes its handle away, a folded Chats leaves
 * Projects the spare height, and the height dragged before comes back on unfold.
 */
import { act, fireEvent, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionStore } from '@/features/sessions/state'
import {
  deliveringResizeObserver,
  forgetResizeObservers,
  resizeObservedTo,
} from '@/test-utils/delivering-resize-observer'
import { nextFrame } from '@/test-utils/next-frame'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { DEFAULT_CHATS_HEIGHT_PX } from '../../state/sidebar-view-fields'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
import { Sidebar } from '../Sidebar'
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

const CHAT_COUNT = 20

function addChats() {
  const chats = Array.from({ length: CHAT_COUNT }, (_, index) => ({
    ...session(`chat-${index}`, `Chat ${index}`, null, 100 + index),
    chatFolderPath: `/home/.openwaggle/chats/chat-${index}`,
  }))
  useChatStore.setState((state) => ({ sessions: [...state.sessions, ...chats] }))
  useSessionStore.setState((state) => ({ sessions: [...state.sessions, ...chats] }))
}

const region = (name: 'Projects' | 'Chats') => screen.getByRole('region', { name })
const foldButton = (name: 'Projects' | 'Chats') =>
  within(region(name)).getByRole('button', { name: new RegExp(`^${name}, \\d+$`) })
const handle = () => screen.queryByRole('separator', { name: 'Resize Chats' })
/** The Chats list's scroll area, whose max height the layout sets. */
const chatsScroller = () => within(region('Chats')).getByRole('list').parentElement

beforeEach(() => {
  resetSearchStores()
  addChats()
  useSidebarViewStore.setState({
    sectionOrder: 'projects-first',
    chatsHeightPx: DEFAULT_CHATS_HEIGHT_PX,
    pagesFolded: false,
    projectsFolded: false,
    chatsFolded: false,
    rowDensity: { pinned: 'oneline', projects: 'oneline', chats: 'oneline' },
  })
})

describe('folding Projects and Chats from their headings', () => {
  it('folds Projects by click, with aria-expanded and aria-controls, and keeps its count', () => {
    render(<Sidebar />)

    const button = foldButton('Projects')
    const name = button.getAttribute('aria-label') ?? ''
    const controls = button.getAttribute('aria-controls')
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(controls && document.getElementById(controls)).toBeInstanceOf(HTMLElement)
    // The heading's controls stay beside the fold button, never inside it.
    expect(within(button).queryAllByRole('button')).toHaveLength(0)

    fireEvent.click(button)

    expect(foldButton('Projects')).toHaveAttribute('aria-expanded', 'false')
    expect(foldButton('Projects')).not.toHaveAttribute('aria-controls')
    expect(name).toMatch(/^Projects, [1-9]\d*$/)
    expect(foldButton('Projects')).toHaveAccessibleName(name)
    expect(within(region('Projects')).queryAllByRole('listitem')).toHaveLength(0)
    expect(useSidebarViewStore.getState().projectsFolded).toBe(true)
    // A folded heading keeps its controls.
    expect(
      within(region('Projects')).getByRole('button', { name: 'Projects options' }),
    ).toBeInTheDocument()

    fireEvent.click(foldButton('Projects'))
    expect(useSidebarViewStore.getState().projectsFolded).toBe(false)
    expect(within(region('Projects')).getAllByRole('listitem').length).toBeGreaterThan(0)
  })

  it('folds and unfolds Chats from the keyboard', async () => {
    const user = userEvent.setup()
    render(<Sidebar />)

    foldButton('Chats').focus()
    await user.keyboard('{Enter}')
    expect(foldButton('Chats')).toHaveAttribute('aria-expanded', 'false')
    expect(within(region('Chats')).queryByRole('list')).toBeNull()
    expect(foldButton('Chats')).toHaveAccessibleName(`Chats, ${CHAT_COUNT}`)

    await user.keyboard(' ')
    expect(foldButton('Chats')).toHaveAttribute('aria-expanded', 'true')
    expect(foldButton('Chats').getAttribute('aria-controls')).toBe(
      within(region('Chats')).getByRole('list').id,
    )
  })

  it('folds and unfolds Projects from the keyboard, keeping focus on its heading', async () => {
    const user = userEvent.setup()
    render(<Sidebar />)

    foldButton('Projects').focus()
    await user.keyboard('{Enter}')
    expect(foldButton('Projects')).toHaveAttribute('aria-expanded', 'false')
    expect(foldButton('Projects')).toHaveFocus()

    await user.keyboard(' ')
    expect(foldButton('Projects')).toHaveAttribute('aria-expanded', 'true')
    expect(foldButton('Projects')).toHaveFocus()
  })

  it('gives Projects the spare height while Chats is folded', () => {
    useSidebarViewStore.setState({ chatsFolded: true })
    render(<Sidebar />)

    expect(region('Projects')).toHaveClass('flex-1')
    expect(region('Chats')).not.toHaveClass('flex-1')
  })

  it('keeps both folds through a search', () => {
    useSidebarViewStore.setState({ projectsFolded: true, chatsFolded: true })
    render(<Sidebar />)

    // A query replaces the sections with one list of results, and clearing it brings them back.
    act(() => useSidebarFilterStore.getState().setQuery('Chat 1'))
    expect(screen.queryByRole('region', { name: 'Projects' })).toBeNull()
    act(() => useSidebarFilterStore.getState().setQuery(''))

    expect(foldButton('Projects')).toHaveAttribute('aria-expanded', 'false')
    expect(foldButton('Chats')).toHaveAttribute('aria-expanded', 'false')
  })

  it('unfolds Chats when its own New chat opens a draft, so the draft row shows', async () => {
    useSidebarViewStore.setState({ chatsFolded: true })
    render(<Sidebar />)

    fireEvent.click(within(region('Chats')).getByRole('button', { name: 'New chat' }))

    expect(useSidebarViewStore.getState().chatsFolded).toBe(false)
    expect(await within(region('Chats')).findByRole('button', { name: /Draft chat/ })).toBeVisible()
  })

  it('opens folded from the stored preference', () => {
    useSidebarViewStore.setState({ projectsFolded: true, chatsFolded: true })
    render(<Sidebar />)

    expect(foldButton('Projects')).toHaveAttribute('aria-expanded', 'false')
    expect(foldButton('Chats')).toHaveAttribute('aria-expanded', 'false')
    // Both headings stack, with no handle and no list.
    expect(handle()).toBeNull()
    expect(within(region('Chats')).queryByRole('list')).toBeNull()
    expect(within(region('Projects')).queryAllByRole('listitem')).toHaveLength(0)
  })

  it('takes the handle away while either is folded, and keeps the dragged height', () => {
    useSidebarViewStore.getState().setChatsHeightPx(96)
    render(<Sidebar />)
    expect(handle()).toHaveAttribute('aria-valuenow', '96')

    fireEvent.click(foldButton('Projects'))
    expect(handle()).toBeNull()
    fireEvent.click(foldButton('Projects'))
    fireEvent.click(foldButton('Chats'))
    expect(handle()).toBeNull()
    fireEvent.click(foldButton('Chats'))

    expect(useSidebarViewStore.getState().chatsHeightPx).toBe(96)
    expect(handle()).toHaveAttribute('aria-valuenow', '96')
  })
})

describe('the height a fold frees, measured', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    forgetResizeObservers()
  })

  /*
   * At 600px: Pages 26 + 6 × 28 = 194, Toolbar 44, no Pinned. Open, Chats is its default five
   * rows (160px) and the handle sits between the two sections. With Projects folded, Chats has
   * 600 − 194 − 44 − 26 − 26 = 310px and no handle.
   */
  it.each(['projects-first', 'chats-first'] as const)(
    'gives Chats the room folded Projects frees, %s',
    async (order) => {
      useSidebarViewStore.getState().setSectionOrder(order)
      vi.stubGlobal('ResizeObserver', deliveringResizeObserver(600))
      render(<Sidebar />)
      await nextFrame()
      await act(async () => resizeObservedTo(600))

      expect(chatsScroller()).toHaveStyle({ maxHeight: `${DEFAULT_CHATS_HEIGHT_PX}px` })
      const [above, below] =
        order === 'projects-first'
          ? (['Projects', 'Chats'] as const)
          : (['Chats', 'Projects'] as const)
      expect(handle()?.previousElementSibling).toBe(region(above))
      expect(handle()?.nextElementSibling).toBe(region(below))

      fireEvent.click(foldButton('Projects'))

      expect(chatsScroller()).toHaveStyle({ maxHeight: '310px' })
      expect(handle()).toBeNull()

      fireEvent.click(foldButton('Projects'))
      expect(chatsScroller()).toHaveStyle({ maxHeight: `${DEFAULT_CHATS_HEIGHT_PX}px` })
    },
  )
})
