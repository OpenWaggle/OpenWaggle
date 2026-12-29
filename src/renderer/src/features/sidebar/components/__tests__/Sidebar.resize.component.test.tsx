import { fromPartial } from '@total-typescript/shoehorn'
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { useRightSidebarCoordinator } from '@/shared/lib/right-sidebar-coordinator'
import { Button } from '@/shared/ui/Button'
import { RIGHT_PANEL_SIZING } from '@/shared/ui/right-sidebar-sizing-presets'
import { useUIStore } from '@/shell/ui-store'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import {
  SIDEBAR_DEFAULT_WIDTH_PX,
  SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX,
  SIDEBAR_RESIZE_BODY_CLASS,
} from '../../lib/sidebar-width'
import { useSidebarViewStore } from '../../state/sidebar-view-store'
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

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  })
  fireEvent(window, new Event('resize'))
}

function shellElement() {
  return qa('sidebar-shell')[0]
}

function resizeRail() {
  return screen.getByRole('separator', { name: 'Resize sidebar' })
}

describe('Sidebar drag resize, collapse/restore, and responsiveness', () => {
  beforeEach(() => {
    resetSidebarStores()
    useRightSidebarCoordinator.setState(useRightSidebarCoordinator.getInitialState())
    routerState.pathname = '/'
    navigateMock.mockReset()
    setViewportWidth(1200)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0)
      return 1
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  })

  afterEach(() => {
    document.body.classList.remove(SIDEBAR_RESIZE_BODY_CLASS)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('drags wider to customize width, clamps against viewport min content room, and double-clicks to reset', () => {
    render(<Sidebar />)

    const shell = shellElement()
    const rail = resizeRail()
    expect(shell).toHaveStyle({ width: `${String(SIDEBAR_DEFAULT_WIDTH_PX)}px` })

    fireEvent.pointerDown(rail, { button: 0, clientX: 316, pointerId: 1 })
    expect(document.body).toHaveClass(SIDEBAR_RESIZE_BODY_CLASS)

    fireEvent.pointerMove(rail, { clientX: 460, pointerId: 1 })
    expect(shell).toHaveStyle({ width: '460px' })

    fireEvent.pointerUp(rail, { clientX: 460, pointerId: 1 })
    expect(document.body).not.toHaveClass(SIDEBAR_RESIZE_BODY_CLASS)
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBe(460)
    expect(shell).toHaveStyle({ width: '460px' })

    // Dragging past viewportWidth - CHAT_MIN_WIDTH clamps so main content retains its floor.
    fireEvent.pointerDown(rail, { button: 0, clientX: 460, pointerId: 2 })
    fireEvent.pointerMove(rail, { clientX: 1100, pointerId: 2 })
    fireEvent.pointerUp(rail, { clientX: 1100, pointerId: 2 })
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBe(
      1200 - SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX,
    )

    fireEvent.doubleClick(rail)
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBeNull()
    expect(shell).toHaveStyle({ width: `${String(SIDEBAR_DEFAULT_WIDTH_PX)}px` })
  })

  it('exposes the resize rail as a focusable separator that resizes and resets via keyboard', () => {
    render(<Sidebar />)
    const rail = resizeRail()
    expect(rail).toHaveAttribute('tabindex', '0')
    expect(rail).toHaveAttribute('aria-valuenow', String(SIDEBAR_DEFAULT_WIDTH_PX))

    fireEvent.keyDown(rail, { key: 'ArrowRight' })
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBe(SIDEBAR_DEFAULT_WIDTH_PX + 16)

    fireEvent.keyDown(rail, { key: 'ArrowLeft' })
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBe(SIDEBAR_DEFAULT_WIDTH_PX)

    fireEvent.keyDown(rail, { key: 'ArrowRight' })
    fireEvent.keyDown(rail, { key: 'Home' })
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBeNull()
  })

  it('scales the default width with interfaceScale and reserves docked Right panel room', () => {
    usePreferencesStore.setState((state) => ({
      settings: {
        ...state.settings,
        appearancePreferences: {
          ...state.settings.appearancePreferences,
          typography: {
            ...state.settings.appearancePreferences.typography,
            interfaceScale: 125,
          },
        },
      },
    }))
    render(<Sidebar />)

    expect(shellElement()).toHaveStyle({ width: '395px' })

    // With a docked Right panel open above its sheet breakpoint, left max reserves both floors.
    act(() => {
      useRightSidebarCoordinator.setState({
        activeClaim: { kind: 'route', requestKey: 'diff', scopeKey: 's1' },
      })
      useSidebarViewStore.getState().setSidebarWidthPx(600)
    })
    expect(shellElement()).toHaveStyle({
      width: `${String(1200 - SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX - RIGHT_PANEL_SIZING.minWidth)}px`,
    })
  })

  it('collapses when dragged far left while preserving saved width, and restores via hovered click or drag', () => {
    useSidebarViewStore.getState().setSidebarWidthPx(420)
    render(<Sidebar />)

    const shell = shellElement()
    const rail = resizeRail()

    fireEvent.pointerDown(rail, { button: 0, clientX: 420, pointerId: 1 })
    fireEvent.pointerMove(rail, { clientX: 40, pointerId: 1 })
    expect(shell).toHaveAttribute('data-sidebar-drag-state', 'collapsed')
    expect(shell).toHaveStyle({ width: '0px' })

    fireEvent.pointerUp(rail, { clientX: 40, pointerId: 1 })
    expect(useUIStore.getState().sidebarOpen).toBe(false)
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBe(420)

    const restoreEdge = qa('sidebar-restore-edge')[0]
    const restoreHandle = screen.getByRole('button', { name: 'Restore sidebar' })
    // Unhovered pointer click on the hidden edge strip does not accidentally open the sidebar.
    fireEvent.click(restoreHandle, { detail: 1 })
    expect(useUIStore.getState().sidebarOpen).toBe(false)

    // Hovering reveals the handle, and clicking reopens at the saved width.
    if (restoreEdge) fireEvent.pointerEnter(restoreEdge, { pointerType: 'mouse' })
    fireEvent.click(restoreHandle, { detail: 1 })
    expect(useUIStore.getState().sidebarOpen).toBe(true)
    expect(shellElement()).toHaveStyle({ width: '420px' })

    // Collapse again and drag right from the edge handle to reopen at a custom width.
    act(() => useUIStore.getState().setSidebarOpen(false))
    const handle = screen.getByRole('button', { name: 'Restore sidebar' })
    fireEvent.pointerDown(handle, { button: 0, clientX: 8, pointerId: 3, pointerType: 'mouse' })
    fireEvent.pointerMove(handle, { clientX: 340, pointerId: 3, pointerType: 'mouse' })
    fireEvent.pointerUp(handle, { clientX: 340, pointerId: 3, pointerType: 'mouse' })
    expect(useUIStore.getState().sidebarOpen).toBe(true)
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBe(340)
  })

  it('cleans up without leaving a stale width when cancelled on blur or collapsed mid-drag', () => {
    render(<Sidebar />)
    const rail = resizeRail()

    fireEvent.pointerDown(rail, { button: 0, clientX: 316, pointerId: 1 })
    fireEvent.pointerMove(rail, { clientX: 20, pointerId: 1 })
    expect(document.body).toHaveClass(SIDEBAR_RESIZE_BODY_CLASS)

    fireEvent(window, new Event('blur'))
    expect(document.body).not.toHaveClass(SIDEBAR_RESIZE_BODY_CLASS)
    expect(useUIStore.getState().sidebarOpen).toBe(true)
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBeNull()

    // Collapsing mid-drag (e.g. Mod+B) unmounts the rail and must keep shell width at 0px.
    fireEvent.pointerDown(rail, { button: 0, clientX: 316, pointerId: 2 })
    fireEvent.pointerMove(rail, { clientX: 420, pointerId: 2 })
    act(() => useUIStore.getState().setSidebarOpen(false))
    expect(document.body).not.toHaveClass(SIDEBAR_RESIZE_BODY_CLASS)
    expect(shellElement()).toHaveStyle({ width: '0px' })
  })

  it('clamps rendered width when the viewport narrows while keeping the saved preference', () => {
    useSidebarViewStore.getState().setSidebarWidthPx(520)
    render(<Sidebar />)

    expect(shellElement()).toHaveStyle({ width: '520px' })

    act(() => setViewportWidth(820))
    expect(shellElement()).toHaveStyle({
      width: `${String(820 - SIDEBAR_MAIN_CONTENT_MIN_WIDTH_PX)}px`,
    })
    expect(useSidebarViewStore.getState().sidebarWidthPx).toBe(520)

    act(() => setViewportWidth(1400))
    expect(shellElement()).toHaveStyle({ width: '520px' })
  })

  it('uses an overlay sheet on narrow viewports without remounting nav, yields Escape to dialogs, and restores focus', () => {
    const media = createMatchMediaController(false)
    render(
      <>
        <Sidebar />
        <Button data-show-sidebar="">Show sidebar</Button>
      </>,
    )

    const navBefore = screen.getByRole('navigation', { name: 'Sidebar' })
    expect(shellElement()).toHaveAttribute('data-sidebar-mode', 'docked')

    act(() => media.setMobile(true))

    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBe(navBefore)
    expect(shellElement()).toHaveAttribute('data-sidebar-mode', 'sheet')
    expect(shellElement()).toHaveAttribute('data-sidebar-state', 'collapsed')
    expect(screen.queryByRole('separator', { name: 'Resize sidebar' })).toBeNull()

    // Open mobile sheet; Escape defers to an open top-layer dialog before closing the sheet.
    act(() => useUIStore.getState().toggleSidebar())
    expect(useUIStore.getState().sidebarMobileOpen).toBe(true)

    const modal = document.createElement('dialog')
    modal.setAttribute('open', '')
    document.body.append(modal)
    try {
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(useUIStore.getState().sidebarMobileOpen).toBe(true)
    } finally {
      modal.remove()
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

    // Clicking a session row navigates and closes the mobile sheet.
    act(() => useUIStore.getState().toggleSidebar())
    fireEvent.click(screen.getByRole('button', { name: 'Project work' }))
    expect(useUIStore.getState().sidebarMobileOpen).toBe(false)

    // Widening back to desktop restores docked mode without remounting nav.
    act(() => {
      useUIStore.getState().setSidebarMobileOpen(true)
      media.setMobile(false)
    })
    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBe(navBefore)
    expect(shellElement()).toHaveAttribute('data-sidebar-mode', 'docked')
    expect(useUIStore.getState().sidebarMobileOpen).toBe(false)
  })

  it('never renders the restore handle on the Settings view', () => {
    routerState.pathname = '/settings'
    useUIStore.setState({ sidebarOpen: false })
    render(<Sidebar />)

    expect(screen.queryByRole('button', { name: 'Restore sidebar' })).toBeNull()
  })
})
