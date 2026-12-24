import { DEFAULT_APPEARANCE_PREFERENCES } from '@shared/types/appearance-preferences'
import { describe, expect, it } from 'vitest'
import {
  installSettingsStoreTestLifecycle,
  loadSettingsModule,
  writeRawSetting,
} from './settings-test-harness'

/** Starts the app again on the same database, as the next launch does. */
async function restart() {
  const { flushSettingsStoreForTests, initializeSettingsStore, resetSettingsStoreForTests } =
    await import('../settings')
  await flushSettingsStoreForTests()
  await resetSettingsStoreForTests()
  await initializeSettingsStore()
}

// ADR 0105: an install from before the switch stays Dark, a new install follows the system.
describe('the Appearance an install starts with', () => {
  installSettingsStoreTestLifecycle()

  it('is System on a new install, and stays System on the next start', async () => {
    const { getSettings } = await loadSettingsModule()
    expect(getSettings().appearancePreferences.appearance).toBe('system')

    // The first start saved other settings too. The next start must not read them as an install
    // from before the switch.
    await restart()
    expect(getSettings().appearancePreferences.appearance).toBe('system')
  })

  it('is Dark on an install that saved settings before the switch', async () => {
    await writeRawSetting('selectedModel', 'anthropic/claude-sonnet-4-5')

    const { getSettings } = await loadSettingsModule()
    expect(getSettings().appearancePreferences.appearance).toBe('dark')

    await restart()
    expect(getSettings().appearancePreferences.appearance).toBe('dark')
  })

  it('keeps the rest of the saved Appearance preferences of such an install', async () => {
    await writeRawSetting('appearancePreferences', {
      ...DEFAULT_APPEARANCE_PREFERENCES,
      appearance: undefined,
      motion: 'reduced',
    })

    const { getSettings } = await loadSettingsModule()
    expect(getSettings().appearancePreferences).toEqual({
      ...DEFAULT_APPEARANCE_PREFERENCES,
      appearance: 'dark',
      motion: 'reduced',
    })
  })

  it.each(['system', 'light', 'dark'] as const)(
    'keeps a saved %s choice across starts',
    async (appearance) => {
      await writeRawSetting('selectedModel', 'anthropic/claude-sonnet-4-5')
      await writeRawSetting('appearancePreferences', {
        ...DEFAULT_APPEARANCE_PREFERENCES,
        appearance,
      })

      const { getSettings } = await loadSettingsModule()
      expect(getSettings().appearancePreferences.appearance).toBe(appearance)

      await restart()
      expect(getSettings().appearancePreferences.appearance).toBe(appearance)
    },
  )

  it.each([
    ['a current Host’s System', 'system', 'system'],
    ['a current Host’s Light', 'light', 'light'],
    ['Dark from a Host that does not know the choice, one that outlived an update', null, 'dark'],
  ] as const)('takes %s from the Host', async (_case, sent, shown) => {
    const { getSettings, hydrateSettingsStoreFromHost } = await loadSettingsModule()
    const { appearance: _current, ...olderPreferences } = getSettings().appearancePreferences
    const appearancePreferences =
      sent === null ? olderPreferences : { ...olderPreferences, appearance: sent }

    hydrateSettingsStoreFromHost({ ...getSettings(), appearancePreferences })

    expect(getSettings().appearancePreferences.appearance).toBe(shown)
  })

  it('keeps a choice made on a new install', async () => {
    const { getSettings, updateSettings } = await loadSettingsModule()
    updateSettings({
      appearancePreferences: { ...DEFAULT_APPEARANCE_PREFERENCES, appearance: 'light' },
    })

    await restart()
    expect(getSettings().appearancePreferences.appearance).toBe('light')
  })
})
