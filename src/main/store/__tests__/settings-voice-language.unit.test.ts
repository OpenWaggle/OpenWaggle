import { describe, expect, it } from 'vitest'
import {
  installSettingsStoreTestLifecycle,
  loadSettingsModule,
  writeRawSetting,
} from './settings-test-harness'

/**
 * **Voice language** (#512): unset until the person picks one, so voice input follows the system's
 * language; a pick is saved and survives a reload.
 */
describe('voiceLanguage setting', () => {
  installSettingsStoreTestLifecycle()

  it('is unset until the user picks one, and keeps the pick', async () => {
    const settings = await loadSettingsModule()
    expect(settings.getSettings().voiceLanguage).toBeNull()

    await settings.updateSettingsDurably({ voiceLanguage: 'de' })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().voiceLanguage).toBe('de')
  })

  it('fails closed on a saved language Whisper does not support', async () => {
    await writeRawSetting('voiceLanguage', 'german')

    const { getSettings } = await loadSettingsModule()

    expect(() => getSettings()).toThrow(/Saved settings are invalid.*voiceLanguage/u)
  })
})
