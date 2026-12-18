import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { useSidebarFilterStore } from '../../state/sidebar-filter-store'
import { SidebarPrimaryActions } from '../SidebarNavigation'

function shortcutHint(label: string) {
  const action = screen.getByRole('button', { name: label })
  return action.querySelector('[data-qa="sidebar-kb"]')?.textContent
}

/** The actions with the search store's query and chip, as the sidebar wires them. */
function ConnectedActions() {
  const query = useSidebarFilterStore((state) => state.query)
  const setQuery = useSidebarFilterStore((state) => state.setQuery)
  const activeState = useSidebarFilterStore((state) => state.activeState)
  return (
    <SidebarPrimaryActions
      onNewSession={vi.fn()}
      onNewChat={vi.fn()}
      search={{
        value: query,
        onChange: setQuery,
        stateActive: activeState !== null,
        combobox: {
          listboxId: 'results',
          activeOptionId: null,
          expanded: query.trim() !== '' || activeState !== null,
          onListKey: vi.fn(),
        },
      }}
    />
  )
}

function renderActions() {
  render(<ConnectedActions />)
}

function onPlatform(userAgent: string) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
}

/**
 * New chat shows the keys its command is bound to now. New session keeps showing its default
 * Mod+N, spelled for the platform, as it always has.
 */
describe('SidebarPrimaryActions', () => {
  beforeEach(() => {
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS },
    })
    useSidebarFilterStore.setState(useSidebarFilterStore.getInitialState())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('names the default keys as macOS spells them', () => {
    onPlatform('Macintosh')
    renderActions()

    expect(shortcutHint('New session')).toBe('⌘N')
    expect(shortcutHint('New chat')).toBe('⌘⌥N')
    expect(shortcutHint('Search')).toBe('⌘F')
  })

  it('names the default keys as Windows and Linux spell them', () => {
    onPlatform('Linux')
    renderActions()

    expect(shortcutHint('New session')).toBe('Ctrl + N')
    expect(shortcutHint('New chat')).toBe('Ctrl + Alt + N')
    expect(shortcutHint('Search')).toBe('Ctrl + F')
  })

  it('follows a rebound New chat, and keeps Mod+N on New session', () => {
    onPlatform('Macintosh')
    usePreferencesStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        shortcutBindings: {
          ...DEFAULT_SETTINGS.shortcutBindings,
          'chat.new': { key: 'T', mod: true },
          'chats.new': { key: 'K', mod: true, shift: true },
        },
      },
    })
    renderActions()

    expect(shortcutHint('New session')).toBe('⌘N')
    expect(shortcutHint('New chat')).toBe('⌘⇧K')
    expect(within(screen.getByRole('button', { name: 'New chat' })).queryByText('⌥⌘N')).toBeNull()
  })

  it('shows no keys for New chat when it has no shortcut', () => {
    usePreferencesStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        shortcutBindings: { ...DEFAULT_SETTINGS.shortcutBindings, 'chats.new': null },
      },
    })
    renderActions()

    expect(shortcutHint('New chat')).toBeUndefined()
  })
})

const searchField = () => screen.queryByRole('combobox', { name: 'Search sessions' })

/** Search is a row until it is pressed, then the field in its place (ADR 0091, decision 10). */
describe('the Search row', () => {
  beforeEach(() => {
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS } })
    useSidebarFilterStore.setState(useSidebarFilterStore.getInitialState())
  })

  it('is a row, not a field, until it is pressed', () => {
    renderActions()

    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument()
    expect(searchField()).toBeNull()
  })

  it('becomes the field in place, focused, and the field holds the search', () => {
    renderActions()

    fireEvent.click(screen.getByRole('button', { name: 'Search' }))

    const field = searchField()
    expect(field).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull()
    fireEvent.change(field ?? document.body, { target: { value: 'alpha' } })
    expect(useSidebarFilterStore.getState().query).toBe('alpha')
  })

  it('opens from Mod+F, through the focus request the shortcut makes', () => {
    renderActions()

    act(() => useSidebarFilterStore.getState().requestFocus())

    expect(searchField()).toHaveFocus()
  })

  it('Escape clears the query and the chip, and puts the row back with focus on it', () => {
    renderActions()
    // The chip opens the field, as pressing one in the State strip does.
    act(() => useSidebarFilterStore.getState().toggleState('error'))
    fireEvent.change(searchField() ?? document.body, { target: { value: 'alpha' } })

    fireEvent.keyDown(searchField() ?? document.body, { key: 'Escape' })

    expect(searchField()).toBeNull()
    expect(screen.getByRole('button', { name: 'Search' })).toHaveFocus()
    expect(useSidebarFilterStore.getState()).toMatchObject({
      query: '',
      activeState: null,
      searchOpen: false,
    })
  })

  it('puts the row back when an empty field loses focus, and keeps a field with a query', () => {
    renderActions()
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    fireEvent.change(searchField() ?? document.body, { target: { value: 'alpha' } })

    fireEvent.blur(searchField() ?? document.body)
    expect(searchField()).toBeInTheDocument()

    fireEvent.change(searchField() ?? document.body, { target: { value: '' } })
    fireEvent.blur(searchField() ?? document.body)
    expect(searchField()).toBeNull()
  })

  it('stays open with nothing typed while a State chip is active', () => {
    renderActions()
    act(() => useSidebarFilterStore.getState().toggleState('error'))

    expect(searchField()).toHaveFocus()
    fireEvent.blur(searchField() ?? document.body)
    expect(searchField()).toBeInTheDocument()
    expect(searchField()).toHaveAttribute('placeholder', 'Search sessions…')
  })
})
