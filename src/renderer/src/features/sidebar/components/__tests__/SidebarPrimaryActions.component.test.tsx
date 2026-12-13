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
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('names the default keys as macOS spells them', () => {
    onPlatform('Macintosh')
    renderActions()

    expect(shortcutHint('New session')).toBe('⌘N')
    expect(shortcutHint('New chat')).toBe('⌘⌥N')
  })

  it('names the default keys as Windows and Linux spell them', () => {
    onPlatform('Linux')
    renderActions()

    expect(shortcutHint('New session')).toBe('Ctrl + N')
    expect(shortcutHint('New chat')).toBe('Ctrl + Alt + N')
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
