import { DEFAULT_AGENT_AUTHORIZATION_MODE } from '@shared/types/agent-authorization'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { describe, expect, it } from 'vitest'
import {
  collectInitialDefaultWrites,
  withInitialAuthorizationMode,
} from '../settings/initial-default-writes'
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

describe('the default access mode', () => {
  it('is Ask for Approval for a new install', () => {
    expect(DEFAULT_AGENT_AUTHORIZATION_MODE).toBe('ask-for-approval')
    expect(DEFAULT_SETTINGS.defaultAuthorizationMode).toBe('ask-for-approval')
  })

  it('keeps a saved mode, whatever it is', () => {
    for (const mode of ['yolo', 'ask-for-approval']) {
      expect(withInitialAuthorizationMode({ defaultAuthorizationMode: mode })).toEqual({
        defaultAuthorizationMode: mode,
      })
      expect(
        collectInitialDefaultWrites({ defaultAuthorizationMode: mode }, DEFAULT_SETTINGS).some(
          (write) => write.key === 'defaultAuthorizationMode',
        ),
      ).toBe(false)
    }
  })

  it('gives an empty settings store the new default', () => {
    expect(withInitialAuthorizationMode({})).toEqual({
      defaultAuthorizationMode: 'ask-for-approval',
    })
  })

  it('keeps YOLO for an install that saved settings before but never chose a mode', () => {
    expect(withInitialAuthorizationMode({ selectedModel: 'openai/gpt-5' })).toEqual({
      selectedModel: 'openai/gpt-5',
      defaultAuthorizationMode: 'yolo',
    })
  })
})

describe('the default access mode in the settings store', () => {
  installSettingsStoreTestLifecycle()

  it('saves Ask for Approval on a new install, and keeps it on the next start', async () => {
    const { getSettings } = await loadSettingsModule()
    expect(getSettings().defaultAuthorizationMode).toBe('ask-for-approval')

    // The first start saved more than the mode. The next start must not read those as an
    // install from before the new default.
    await restart()
    expect(getSettings().defaultAuthorizationMode).toBe('ask-for-approval')
  })

  it('keeps YOLO for an install from before the new default that never chose a mode', async () => {
    await writeRawSetting('selectedModel', 'anthropic/claude-sonnet-4-5')
    await writeRawSetting('recentProjects', ['/Users/someone/code/app'])

    const { getSettings, updateSettings } = await loadSettingsModule()
    expect(getSettings().defaultAuthorizationMode).toBe('yolo')

    await restart()
    expect(getSettings().defaultAuthorizationMode).toBe('yolo')

    // It is an ordinary saved choice from then on.
    updateSettings({ defaultAuthorizationMode: 'ask-for-approval' })
    await restart()
    expect(getSettings().defaultAuthorizationMode).toBe('ask-for-approval')
  })

  it.each(['yolo', 'ask-for-approval'] as const)(
    'keeps a saved %s choice across starts',
    async (mode) => {
      await writeRawSetting('selectedModel', 'anthropic/claude-sonnet-4-5')
      await writeRawSetting('defaultAuthorizationMode', mode)

      const { getSettings } = await loadSettingsModule()
      expect(getSettings().defaultAuthorizationMode).toBe(mode)

      await restart()
      expect(getSettings().defaultAuthorizationMode).toBe(mode)
    },
  )

  it('keeps a saved choice made on a new install', async () => {
    const { getSettings, updateSettings } = await loadSettingsModule()
    updateSettings({ defaultAuthorizationMode: 'yolo' })

    await restart()
    expect(getSettings().defaultAuthorizationMode).toBe('yolo')
  })
})
