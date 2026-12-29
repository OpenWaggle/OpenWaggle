import { fromPartial } from '@total-typescript/shoehorn'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { Sidebar } from '../Sidebar'
import { qa, resetSidebarStores } from './sidebar-sections.test-utils'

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
vi.mock('@/features/pull-requests', () => ({
  PullRequestsSidebarFigure: () => null,
  usePullRequestsPagePrefetchIntent: () => ({}),
}))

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

function createMatchMediaController(initialMatches: boolean) {
  let matches = initialMatches
  const listeners = new Set<(event: MediaQueryListEvent) => void>()

  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('max-width: 767px') ? matches : false
    },
    media: query,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener)
    },
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener)
    },
  }))

  return {
    setMobile(next: boolean) {
      matches = next
      for (const listener of listeners) {
        listener(fromPartial<MediaQueryListEvent>({ matches: next }))
      }
    },
  }
}

describe('Sidebar narrow-viewport modal sheet', () => {
  beforeEach(() => {
    resetSidebarStores()
    routerState.pathname = '/'
    navigateMock.mockReset()
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0)
      return 1
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('switches to a sheet without remounting nav, yields Escape to overlays and text inputs, and restores focus', async () => {
    const media = createMatchMediaController(false)
    render(
      <>
        <Sidebar />
        <Button data-show-sidebar="">Show sidebar</Button>
      </>,
    )

    const shell = () => qa('sidebar-shell')[0]
    const navBefore = screen.getByRole('navigation', { name: 'Sidebar' })
    expect(shell()).toHaveAttribute('data-sidebar-mode', 'docked')

    act(() => media.setMobile(true))

    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBe(navBefore)
    expect(shell()).toHaveAttribute('data-sidebar-mode', 'sheet')
    expect(shell()).toHaveAttribute('data-sidebar-state', 'collapsed')
    expect(screen.queryByRole('separator', { name: 'Resize sidebar' })).toBeNull()

    // Escape defers to an open top-layer dialog before closing the sheet.
    act(() => useUIStore.getState().toggleSidebar())
    expect(useUIStore.getState().sidebarMobileOpen).toBe(true)
    await waitFor(() => expect(navBefore.contains(document.activeElement)).toBe(true))

    const modal = document.createElement('dialog')
    modal.setAttribute('open', '')
    document.body.append(modal)
    try {
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(useUIStore.getState().sidebarMobileOpen).toBe(true)
    } finally {
      modal.remove()
    }

    // Escape inside a text input leaves the sheet open so rename inputs can handle Escape.
    const input = document.createElement('input')
    navBefore.append(input)
    try {
      input.focus()
      fireEvent.keyDown(input, { key: 'Escape' })
      expect(useUIStore.getState().sidebarMobileOpen).toBe(true)
    } finally {
      input.remove()
    }

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(useUIStore.getState().sidebarMobileOpen).toBe(false)

    // Backdrop click focuses the backdrop button inside the shell, then moves focus to Show sidebar.
    act(() => useUIStore.getState().toggleSidebar())
    const backdrop = screen.getByRole('button', { name: 'Close sidebar' })
    backdrop.focus()
    fireEvent.click(backdrop)
    expect(useUIStore.getState().sidebarMobileOpen).toBe(false)
    expect(screen.getByRole('button', { name: 'Show sidebar' })).toHaveFocus()

    // Clicking a session row navigates, closes the sheet, and restores focus to Show sidebar.
    act(() => useUIStore.getState().toggleSidebar())
    const sessionRow = screen.getByRole('button', { name: 'Project work' })
    sessionRow.focus()
    fireEvent.click(sessionRow)
    expect(useUIStore.getState().sidebarMobileOpen).toBe(false)
    expect(screen.getByRole('button', { name: 'Show sidebar' })).toHaveFocus()

    // Widening back to desktop restores docked mode without remounting nav.
    act(() => {
      useUIStore.getState().setSidebarMobileOpen(true)
      media.setMobile(false)
    })
    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBe(navBefore)
    expect(shell()).toHaveAttribute('data-sidebar-mode', 'docked')
    expect(useUIStore.getState().sidebarMobileOpen).toBe(false)
  })

  it('moves initial focus into the mobile sheet and wraps Tab cycling between first and last focusables', async () => {
    createMatchMediaController(true)
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(
      fromPartial<DOMRectList>({ length: 1 }),
    )
    render(
      <>
        <Sidebar />
        <Button data-show-sidebar="">Show sidebar</Button>
      </>,
    )

    act(() => useUIStore.getState().toggleSidebar())

    const nav = screen.getByRole('navigation', { name: 'Sidebar' })
    const focusables = Array.from(
      nav.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    )
    const first = focusables[0]
    const last = focusables.at(-1)
    expect(first).toBeDefined()
    expect(last).toBeDefined()
    await waitFor(() => expect(first).toHaveFocus())

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(last).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Tab' })
    expect(first).toHaveFocus()
  })
})
