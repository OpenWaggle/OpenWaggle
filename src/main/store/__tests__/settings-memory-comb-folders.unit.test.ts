import { describe, expect, it } from 'vitest'
import {
  installSettingsStoreTestLifecycle,
  loadSettingsModule,
  writeRawSetting,
} from './settings-test-harness'

/** **Memory** (#622): the folders Comb keeps notes in when the user chose them. */
describe('memoryCombFolders setting', () => {
  installSettingsStoreTestLifecycle()

  it('chooses no folder until the user does, so notes stay in user data', async () => {
    const { getSettings } = await loadSettingsModule()

    expect(getSettings().memoryCombFolders).toEqual({ personal: null, projects: {} })
  })

  it('saves full paths, and drops a folder that is not one', async () => {
    const settings = await loadSettingsModule()

    await settings.updateSettingsDurably({
      memoryCombFolders: {
        personal: '/Users/ana/Sync/Notes',
        projects: { '/work/openwaggle': '/Users/ana/Sync/OpenWaggle notes', '/work/b': 'notes' },
      },
    })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().memoryCombFolders).toEqual({
      personal: '/Users/ana/Sync/Notes',
      projects: { '/work/openwaggle': '/Users/ana/Sync/OpenWaggle notes' },
    })
  })

  it('fails closed on a saved value of the wrong shape', async () => {
    await writeRawSetting('memoryCombFolders', 'notes')
    const { getSettings } = await loadSettingsModule()

    expect(() => getSettings()).toThrow(/Saved settings are invalid.*memoryCombFolders/u)
  })
})
