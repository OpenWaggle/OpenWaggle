import { describe, expect, it } from 'vitest'
import {
  installSettingsStoreTestLifecycle,
  loadSettingsModule,
  writeRawSetting,
} from './settings-test-harness'

/** Settings > Memory's rules (#622 decisions 10 and 16). */
describe('Memory settings', () => {
  installSettingsStoreTestLifecycle()

  it('start a new profile with Personal notes used in projects and an 800-token limit', async () => {
    const { getSettings } = await loadSettingsModule()

    expect(getSettings()).toMatchObject({
      memoryPersonalNotesInProjects: true,
      memoryAlwaysLoadedLimit: 800,
      memoryByProject: {},
    })
  })

  it('keep what the user chose', async () => {
    const settings = await loadSettingsModule()

    await settings.updateSettingsDurably({
      memoryPersonalNotesInProjects: false,
      memoryAlwaysLoadedLimit: 1600,
      memoryByProject: { '/repo': { usePersonalNotes: false, keepProjectNotes: true } },
    })
    await settings.refreshSettingsStore()

    expect(settings.getSettings()).toMatchObject({
      memoryPersonalNotesInProjects: false,
      memoryAlwaysLoadedLimit: 1600,
      memoryByProject: { '/repo': { usePersonalNotes: false, keepProjectNotes: true } },
    })
  })

  it.each([
    ['a limit the setting does not offer', 'memoryAlwaysLoadedLimit', 1000],
    [
      'a project switch that is not on or off',
      'memoryByProject',
      { '/repo': { usePersonalNotes: 'yes' } },
    ],
  ])('fail closed on %s', async (_label, key, value) => {
    await writeRawSetting(key, value)

    const { getSettings } = await loadSettingsModule()

    expect(() => getSettings()).toThrow(new RegExp(`Saved settings are invalid.*${key}`, 'u'))
  })
})

describe('the one-time explanation of Memory (#622 decision 20)', () => {
  installSettingsStoreTestLifecycle()

  it('starts unseen and keeps the row it was shown in, then that it was dismissed', async () => {
    const settings = await loadSettingsModule()
    expect(settings.getSettings().memoryFirstSaveExplanation).toBeNull()

    await settings.updateSettingsDurably({
      memoryFirstSaveExplanation: { toolCallId: 'call-1', dismissed: false },
    })
    await settings.updateSettingsDurably({
      memoryFirstSaveExplanation: { toolCallId: 'call-1', dismissed: true },
    })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().memoryFirstSaveExplanation).toEqual({
      toolCallId: 'call-1',
      dismissed: true,
    })
  })
})
