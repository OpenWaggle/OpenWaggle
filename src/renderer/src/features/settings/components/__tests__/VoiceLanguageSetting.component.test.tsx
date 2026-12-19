import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'

const ipc = vi.hoisted(() => ({
  updateSettings: vi.fn(),
  getSystemVoiceLanguage: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(ipc),
}))

import { usePreferencesStore } from '../../state/preferences-store'
import { VoiceLanguageSetting } from '../sections/VoiceLanguageSetting'

function voiceLanguageSelect() {
  return screen.getByRole('combobox', { name: 'Voice language' })
}

/** Settings > General > Voice language (#512). */
describe('VoiceLanguageSetting', () => {
  beforeEach(() => {
    ipc.updateSettings.mockReset().mockResolvedValue({ ok: true })
    ipc.getSystemVoiceLanguage.mockReset().mockResolvedValue('de')
    usePreferencesStore.setState({ settings: DEFAULT_SETTINGS })
  })

  it("shows the system's language until the user picks one, then saves the pick", async () => {
    renderWithQueryClient(<VoiceLanguageSetting />)

    await waitFor(() => expect(voiceLanguageSelect()).toHaveValue('de'))
    expect(screen.getByRole('option', { name: 'German' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Hawaiian' })).toBeInTheDocument()

    fireEvent.change(voiceLanguageSelect(), { target: { value: 'fr' } })

    await waitFor(() => expect(ipc.updateSettings).toHaveBeenCalledWith({ voiceLanguage: 'fr' }))
    await waitFor(() => expect(voiceLanguageSelect()).toHaveValue('fr'))
    expect(usePreferencesStore.getState().settings.voiceLanguage).toBe('fr')
  })

  it("shows a saved pick instead of the system's language", async () => {
    usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceLanguage: 'ja' } })

    renderWithQueryClient(<VoiceLanguageSetting />)

    expect(voiceLanguageSelect()).toHaveValue('ja')
    expect(voiceLanguageSelect()).toBeEnabled()
  })
})
