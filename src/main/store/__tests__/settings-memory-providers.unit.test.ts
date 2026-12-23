import { describe, expect, it } from 'vitest'
import { installSettingsStoreTestLifecycle, loadSettingsModule } from './settings-test-harness'

const VAULT = 'ext:obsidian/vault'

/** Which Memory providers are on and where new notes go (ADR 0097). */
describe('Memory provider settings', () => {
  installSettingsStoreTestLifecycle()

  it('start with Comb as the write destination, no provider listed and no pins', async () => {
    const { getSettings } = await loadSettingsModule()

    expect(getSettings()).toMatchObject({
      memoryProvidersEnabled: {},
      memorySaveDestination: 'comb',
      memoryProviderPins: {},
    })
  })

  it('keep a provider turned on, the destination moved to it, and its pins', async () => {
    const settings = await loadSettingsModule()

    await settings.updateSettingsDurably({ memoryProvidersEnabled: { [VAULT]: true } })
    await settings.updateSettingsDurably({ memorySaveDestination: VAULT })
    await settings.updateSettingsDurably({
      memoryProvidersEnabled: { [VAULT]: true, comb: false },
      memoryProviderPins: { [VAULT]: { personal: { 'Travel.md': 'always' } } },
    })
    await settings.refreshSettingsStore()

    expect(settings.getSettings()).toMatchObject({
      memoryProvidersEnabled: { [VAULT]: true, comb: false },
      memorySaveDestination: VAULT,
      memoryProviderPins: { [VAULT]: { personal: { 'Travel.md': 'always' } } },
    })
  })

  it('keep the note link schemes allowed per extension, once each, and drop emptied ones (Q53)', async () => {
    const settings = await loadSettingsModule()
    expect(settings.getSettings().extensionOpenUrlSchemesAllowed).toEqual({})

    await settings.updateSettingsDurably({
      extensionOpenUrlSchemesAllowed: {
        'memory-notebook': ['obsidian', 'obsidian', 'zotero'],
        emptied: [],
      },
    })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().extensionOpenUrlSchemesAllowed).toEqual({
      'memory-notebook': ['obsidian', 'zotero'],
    })
  })

  it('refuse to turn off the write destination, or to save to a provider that is off', async () => {
    const settings = await loadSettingsModule()

    await expect(
      settings.updateSettingsDurably({ memoryProvidersEnabled: { comb: false } }),
    ).rejects.toThrow(/comb is where new notes are saved/u)
    await expect(settings.updateSettingsDurably({ memorySaveDestination: VAULT })).rejects.toThrow(
      /cannot be turned off/u,
    )
    expect(settings.getSettings()).toMatchObject({
      memoryProvidersEnabled: {},
      memorySaveDestination: 'comb',
    })
  })
})
