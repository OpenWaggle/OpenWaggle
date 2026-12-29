import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { SidebarToolbar } from '../SidebarNavigation'

/** The toolbar wired to the search store, as the sidebar wires it. */
function ConnectedToolbar({
  onNewSession = vi.fn(),
  onOpenProject = vi.fn(),
}: {
  readonly onNewSession?: (event: React.MouseEvent<HTMLButtonElement>) => void
  readonly onOpenProject?: () => void
}) {
  const query = useSidebarFilterStore((state) => state.query)
  const activeState = useSidebarFilterStore((state) => state.activeState)
  const setQuery = useSidebarFilterStore((state) => state.setQuery)
  return (
    <SidebarToolbar
      onNewSession={onNewSession}
      onOpenProject={onOpenProject}
      search={{
        value: query,
        onChange: setQuery,
        stateActive: activeState !== null,
        combobox: {
          listboxId: 'results',
          activeOptionId: null,
          expanded: activeState !== null || query.trim() !== '',
          onListKey: vi.fn(),
        },
      }}
    />
  )
}

function onPlatform(userAgent: string) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
}

const searchField = () => screen.getByRole('combobox', { name: 'Search sessions' })

describe('SidebarToolbar', () => {
  beforeEach(() => {
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS } })
    useSidebarFilterStore.setState(useSidebarFilterStore.getInitialState())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the Search input with platform shortcut hint alongside New session and Open project folder', () => {
    onPlatform('Macintosh')
    const { unmount } = render(<ConnectedToolbar />)

    expect(searchField()).toBeInTheDocument()
    expect(document.querySelector('[data-qa="sidebar-kb"]')?.textContent).toBe('⌘F')
    expect(screen.getByRole('button', { name: 'New session' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open project folder' })).toBeInTheDocument()
    unmount()

    onPlatform('Linux')
    render(<ConnectedToolbar />)
    expect(document.querySelector('[data-qa="sidebar-kb"]')?.textContent).toBe('Ctrl + F')
  })

  it('focuses the Search input on Mod+F and clears it with Escape or the clear button', () => {
    render(<ConnectedToolbar />)

    act(() => useSidebarFilterStore.getState().requestFocus())
    expect(searchField()).toHaveFocus()

    fireEvent.change(searchField(), { target: { value: 'alpha' } })
    expect(useSidebarFilterStore.getState().query).toBe('alpha')
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(useSidebarFilterStore.getState().query).toBe('')
    expect(searchField()).toHaveFocus()

    fireEvent.change(searchField(), { target: { value: 'beta' } })
    fireEvent.keyDown(searchField(), { key: 'Escape' })
    expect(useSidebarFilterStore.getState().query).toBe('')
    expect(searchField()).not.toHaveFocus()
  })

  it('Escape clears both the query and an active state chip and blurs the input', () => {
    render(<ConnectedToolbar />)

    act(() => useSidebarFilterStore.getState().toggleState('error'))
    expect(searchField()).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeInTheDocument()

    fireEvent.change(searchField(), { target: { value: 'alpha' } })
    fireEvent.keyDown(searchField(), { key: 'Escape' })

    expect(searchField()).not.toHaveFocus()
    expect(useSidebarFilterStore.getState()).toMatchObject({
      activeState: null,
      query: '',
    })
  })

  it('forwards New session clicks (including shiftKey) and Open project folder clicks', () => {
    const onNewSession = vi.fn()
    const onOpenProject = vi.fn()
    render(<ConnectedToolbar onNewSession={onNewSession} onOpenProject={onOpenProject} />)

    fireEvent.click(screen.getByRole('button', { name: 'New session' }), { shiftKey: true })
    expect(onNewSession).toHaveBeenCalledOnce()
    expect(onNewSession.mock.calls[0]?.[0]?.shiftKey).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Open project folder' }))
    expect(onOpenProject).toHaveBeenCalledOnce()
  })
})
