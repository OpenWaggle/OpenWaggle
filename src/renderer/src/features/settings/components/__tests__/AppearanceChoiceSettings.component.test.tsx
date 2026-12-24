import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ipc = vi.hoisted(() => ({
  updateSettings: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

import { useUIStore } from '@/shell/ui-store'
import { usePreferencesStore } from '../../state/preferences-store'
import { AppearanceChoiceSettings } from '../sections/AppearanceChoiceSettings'

function appearanceChoices() {
  return within(screen.getByRole('group', { name: 'Appearance' }))
}

function pressed() {
  return appearanceChoices()
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.textContent)
}

function withAppearance(appearance: 'system' | 'light' | 'dark') {
  usePreferencesStore.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      appearancePreferences: { ...DEFAULT_SETTINGS.appearancePreferences, appearance },
    },
    persistedAppearancePreferences: {
      ...DEFAULT_SETTINGS.appearancePreferences,
      appearance,
    },
  })
}

describe('AppearanceChoiceSettings', () => {
  beforeEach(() => {
    ipc.updateSettings.mockReset().mockResolvedValue({ ok: true })
    withAppearance('system')
  })

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme')
  })

  it('offers System, Light and Dark, and says what System shows right now', () => {
    document.documentElement.setAttribute('data-theme', 'light')
    render(<AppearanceChoiceSettings />)

    expect(
      appearanceChoices()
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['System', 'Light', 'Dark'])
    expect(pressed()).toEqual(['System'])
    expect(screen.getByRole('group', { name: 'Appearance' })).toHaveAccessibleDescription(
      'Follows your computer, which is light right now.',
    )
  })

  it('saves a choice made from the keyboard and shows it in the window at once', async () => {
    const user = userEvent.setup()
    render(<AppearanceChoiceSettings />)

    await user.tab()
    await user.tab()
    expect(appearanceChoices().getByRole('button', { name: 'Light' })).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(pressed()).toEqual(['Light'])
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    expect(screen.getByRole('group', { name: 'Appearance' })).toHaveAccessibleDescription(
      'Stays the same whatever your computer is set to.',
    )
    await waitFor(() =>
      expect(ipc.updateSettings).toHaveBeenCalledWith({
        appearancePreferences: { ...DEFAULT_SETTINGS.appearancePreferences, appearance: 'light' },
      }),
    )
  })

  it('puts the saved choice back and says so when the save fails', async () => {
    const showToast = vi.fn()
    useUIStore.setState({ showToast })
    withAppearance('dark')
    ipc.updateSettings.mockResolvedValue({ ok: false, error: 'Settings are read-only.' })
    const user = userEvent.setup()
    render(<AppearanceChoiceSettings />)

    await user.click(appearanceChoices().getByRole('button', { name: 'Light' }))

    await waitFor(() => expect(pressed()).toEqual(['Dark']))
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(showToast).toHaveBeenCalledWith('Settings are read-only.', 'error')
  })
})
