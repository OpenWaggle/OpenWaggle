import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreferencesStore } from '@/features/settings/state'
import { SidebarPrimaryActions } from '../SidebarNavigation'

function shortcutHint(label: string) {
  const action = screen.getByRole('button', { name: label })
  return action.querySelector('[data-qa="sidebar-kb"]')?.textContent
}

function renderActions() {
  render(<SidebarPrimaryActions onNewSession={vi.fn()} onNewChat={vi.fn()} />)
}

/** The New session and New chat rows show the keys their commands are bound to now. */
describe('SidebarPrimaryActions', () => {
  beforeEach(() => {
    usePreferencesStore.setState({
      settings: { ...DEFAULT_SETTINGS },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('names the keys as Windows and Linux spell them, as the command palette does', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Linux')
    renderActions()

    // New session has two default rules, Mod+N and Mod+Shift+O; the binding names the last.
    expect(shortcutHint('New session')).toBe('Ctrl + Shift + O')
    expect(shortcutHint('New chat')).toBe('Ctrl + Alt + N')
  })

  it('shows a rebound shortcut', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Macintosh')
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

    expect(shortcutHint('New session')).toBe('⌘T')
    expect(shortcutHint('New chat')).toBe('⌘⇧K')
    expect(within(screen.getByRole('button', { name: 'New chat' })).queryByText('⌥⌘N')).toBeNull()
  })

  it('shows no keys for a command with no shortcut', () => {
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
