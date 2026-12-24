import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    updateSettings: vi.fn().mockResolvedValue(undefined),
    listSyntaxThemes: vi.fn().mockResolvedValue({ themes: [], languages: [], appearances: [] }),
  },
}))

import { usePreferencesStore } from '@/features/settings/state'
import { SyntaxThemePicker } from '../sections/SyntaxThemePicker'

function profiles() {
  return within(screen.getByRole('region', { name: 'Color and syntax' }))
}

function editedProfile() {
  return profiles()
    .getAllByRole('button', { pressed: true })
    .filter((card) =>
      ['Light', 'Dark', 'High Contrast Light', 'High Contrast Dark'].includes(
        card.getAttribute('aria-label') ?? '',
      ),
    )
    .map((card) => card.getAttribute('aria-label'))
}

/** The palette named over the live preview, which follows the profile being edited. */
function previewedPalette() {
  return screen.getByText('Live workspace preview').nextElementSibling?.textContent
}

function showAppearance(name: 'light' | 'dark') {
  document.documentElement.setAttribute('data-theme', name)
}

describe('SyntaxThemePicker', () => {
  beforeEach(() => {
    usePreferencesStore.setState({ ...usePreferencesStore.getInitialState() })
  })

  afterEach(() => {
    document.documentElement.removeAttribute('data-theme')
  })

  it.each([
    { appearance: 'light', profile: 'Light', palette: 'Light+' },
    { appearance: 'dark', profile: 'Dark', palette: 'Dark+' },
  ] as const)(
    'opens on the $profile profile in the $appearance Appearance',
    ({ appearance, profile, palette }) => {
      showAppearance(appearance)
      render(<SyntaxThemePicker />)

      expect(editedProfile()).toEqual([profile])
      expect(previewedPalette()).toBe(palette)
    },
  )

  it('moves to the profile of a new Appearance, and still edits another card when asked', async () => {
    showAppearance('dark')
    render(<SyntaxThemePicker />)

    await act(async () => showAppearance('light'))
    expect(editedProfile()).toEqual(['Light'])
    expect(previewedPalette()).toBe('Light+')

    fireEvent.click(profiles().getByRole('button', { name: 'Dark' }))
    expect(editedProfile()).toEqual(['Dark'])
    expect(previewedPalette()).toBe('Dark+')
  })
})
