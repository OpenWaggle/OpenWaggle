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
  return within(screen.getByRole('radiogroup', { name: 'Appearance' }))
}

function checked() {
  return appearanceChoices()
    .getAllByRole('radio', { checked: true })
    .map((radio) => radio.textContent)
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
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['System', 'Light', 'Dark'])
    expect(checked()).toEqual(['System'])
    expect(screen.getByRole('radiogroup', { name: 'Appearance' })).toHaveAccessibleDescription(
      'Follows your computer, which is light right now.',
    )
  })

  it('saves a choice made with the arrow keys and shows it in the window at once', async () => {
    const user = userEvent.setup()
    render(<AppearanceChoiceSettings />)

    // One tab stop, on the checked option; an arrow key moves and chooses.
    await user.tab()
    expect(appearanceChoices().getByRole('radio', { name: 'System' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')

    expect(appearanceChoices().getByRole('radio', { name: 'Light' })).toHaveFocus()
    expect(checked()).toEqual(['Light'])
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    expect(screen.getByRole('radiogroup', { name: 'Appearance' })).toHaveAccessibleDescription(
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

    await user.click(appearanceChoices().getByRole('radio', { name: 'Light' }))

    await waitFor(() => expect(checked()).toEqual(['Dark']))
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(showToast).toHaveBeenCalledWith('Settings are read-only.', 'error')
  })

  it('keeps the choices inert while a save is under way', async () => {
    const save = Promise.withResolvers<{ ok: true }>()
    ipc.updateSettings.mockReturnValue(save.promise)
    const user = userEvent.setup()
    render(<AppearanceChoiceSettings />)

    await user.click(appearanceChoices().getByRole('radio', { name: 'Dark' }))
    expect(screen.getByRole('radiogroup', { name: 'Appearance' })).toHaveAttribute(
      'aria-busy',
      'true',
    )
    await user.click(appearanceChoices().getByRole('radio', { name: 'Light' }))
    expect(checked()).toEqual(['Dark'])

    save.resolve({ ok: true })
    await waitFor(() =>
      expect(screen.getByRole('radiogroup', { name: 'Appearance' })).not.toHaveAttribute(
        'aria-busy',
      ),
    )
    expect(ipc.updateSettings).toHaveBeenCalledOnce()
  })
})
