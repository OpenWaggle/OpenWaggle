import { describe, expect, it } from 'vitest'
import {
  installSettingsStoreTestLifecycle,
  loadSettingsModule,
  writeRawSetting,
} from './settings-test-harness'

/** **Chat instructions** (ADR 0075): one app-wide text the agent of every Chat gets. */
describe('chatInstructions setting', () => {
  installSettingsStoreTestLifecycle()

  it('is empty until the user writes some', async () => {
    const { getSettings } = await loadSettingsModule()

    expect(getSettings().chatInstructions).toBe('')
  })

  it('saves the text as the user wrote it', async () => {
    const text = 'Answer in Portuguese.\n\nI am not a developer.'
    const settings = await loadSettingsModule()

    await settings.updateSettingsDurably({ chatInstructions: text })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().chatInstructions).toBe(text)
  })

  it('fails closed on a saved value that is not text', async () => {
    await writeRawSetting('chatInstructions', 42)

    const { getSettings } = await loadSettingsModule()

    expect(() => getSettings()).toThrow(/Saved settings are invalid.*chatInstructions/u)
  })
})
