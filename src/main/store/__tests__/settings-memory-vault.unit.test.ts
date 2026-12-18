import { describe, expect, it } from 'vitest'
import {
  installSettingsStoreTestLifecycle,
  loadSettingsModule,
  writeRawSetting,
} from './settings-test-harness'

/** **Vault provider** (#622 decision 24): which provider keeps notes, and the vault's folders. */
describe('memoryProvider and memoryVault settings', () => {
  installSettingsStoreTestLifecycle()

  it('keeps notes in Comb with no vault chosen until the user picks one', async () => {
    const { getSettings } = await loadSettingsModule()

    expect(getSettings().memoryProvider).toBe('comb')
    expect(getSettings().memoryVault).toEqual({
      folder: null,
      agentFolder: 'OpenWaggle',
      excludedFolders: [],
      projects: {},
    })
  })

  it('saves the vault, and keeps only folders that stay inside it', async () => {
    const settings = await loadSettingsModule()

    await settings.updateSettingsDurably({
      memoryProvider: 'vault',
      memoryVault: {
        folder: '/Users/ana/Vault',
        agentFolder: ' Agent/Notes/ ',
        excludedFolders: ['Private', 'Journal/2026/', '../Elsewhere', '/Users/ana', ''],
        projects: { '/work/a': 'Work/A', '/work/b': '../B', '/work/c': '/abs' },
      },
    })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().memoryProvider).toBe('vault')
    expect(settings.getSettings().memoryVault).toEqual({
      folder: '/Users/ana/Vault',
      agentFolder: 'Agent/Notes',
      excludedFolders: ['Private', 'Journal/2026'],
      projects: { '/work/a': 'Work/A' },
    })
  })

  it.each([['../Out'], ['/abs'], ['  '], ['.']])(
    'keeps the default agent folder for %j, which would leave the vault',
    async (agentFolder) => {
      const settings = await loadSettingsModule()

      await settings.updateSettingsDurably({
        memoryVault: { folder: null, agentFolder, excludedFolders: [], projects: {} },
      })

      expect(settings.getSettings().memoryVault.agentFolder).toBe('OpenWaggle')
    },
  )

  it.each([['.obsidian'], ['.trash/OpenWaggle'], ['Notes/.hidden'], [' .private ']])(
    'refuses the hidden folder %j, which the vault walk never reads, as the agent or a project folder',
    async (hidden) => {
      const settings = await loadSettingsModule()

      await settings.updateSettingsDurably({
        memoryVault: {
          folder: null,
          agentFolder: hidden,
          excludedFolders: [],
          projects: { '/work/a': hidden, '/work/b': 'Work/B' },
        },
      })

      expect(settings.getSettings().memoryVault.agentFolder).toBe('OpenWaggle')
      expect(settings.getSettings().memoryVault.projects).toEqual({ '/work/b': 'Work/B' })
    },
  )

  it('keeps a hidden left-out folder, which the walk skips anyway, in the Left out list', async () => {
    const settings = await loadSettingsModule()

    await settings.updateSettingsDurably({
      memoryVault: {
        folder: null,
        agentFolder: 'OpenWaggle',
        excludedFolders: ['.private', '..notes', 'Journal/.drafts', '../Out', '..'],
        projects: {},
      },
    })
    await settings.refreshSettingsStore()

    expect(settings.getSettings().memoryVault.excludedFolders).toEqual([
      '.private',
      '..notes',
      'Journal/.drafts',
    ])
  })

  it('fails closed on a saved provider it does not know', async () => {
    await writeRawSetting('memoryProvider', 'notion')
    const { getSettings } = await loadSettingsModule()

    expect(() => getSettings()).toThrow(/Saved settings are invalid.*memoryProvider/u)
  })
})
