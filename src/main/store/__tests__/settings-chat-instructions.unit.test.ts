import { describe, expect, it } from 'vitest'
import {
  installSettingsStoreTestLifecycle,
  loadSettingsModule,
  writeRawSetting,
} from './settings-test-harness'

/** **Chat instructions** (ADR 0076): one app-wide text the agent of every Chat gets. */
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

/**
 * **Memory** in Chats (#622): on for a new profile (decision 17; the first-time choice for an
 * upgraded one is in settings-memory-first-time.unit.test.ts).
 */
describe('memoryInChats setting', () => {
  installSettingsStoreTestLifecycle()

  it('is on for a new profile, and stays off once the user turns it off', async () => {
    const settings = await loadSettingsModule()
    expect(settings.getSettings().memoryInChats).toBe(true)

    await settings.updateSettingsDurably({ memoryInChats: false })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().memoryInChats).toBe(false)
  })
})

/** "Ask me before saving" (#622 decision 2): off, so only outside content asks before a save. */
describe('memoryAskBeforeSaving setting', () => {
  installSettingsStoreTestLifecycle()

  it('is off until the user turns it on, and stays on once saved', async () => {
    const settings = await loadSettingsModule()
    expect(settings.getSettings().memoryAskBeforeSaving).toBe(false)

    await settings.updateSettingsDurably({ memoryAskBeforeSaving: true })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().memoryAskBeforeSaving).toBe(true)
  })
})

/**
 * "Resume runs when a usage limit resets" (#735): off, so every Usage-limit pause waits for the
 * person until they choose otherwise.
 */
describe('resumeAtUsageLimitReset setting', () => {
  installSettingsStoreTestLifecycle()

  it('is off until the user turns it on, and stays on once saved', async () => {
    const settings = await loadSettingsModule()
    expect(settings.getSettings().resumeAtUsageLimitReset).toBe(false)

    await settings.updateSettingsDurably({ resumeAtUsageLimitReset: true })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().resumeAtUsageLimitReset).toBe(true)
  })

  it('fails closed on a saved value that is not a switch', async () => {
    await writeRawSetting('resumeAtUsageLimitReset', 'yes')

    const { getSettings } = await loadSettingsModule()

    expect(() => getSettings()).toThrow(/Saved settings are invalid.*resumeAtUsageLimitReset/u)
  })
})
