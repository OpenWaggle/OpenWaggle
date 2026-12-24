import type { AppearanceChoice } from '@shared/types/appearance-preferences'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The saved-choice file and the native Appearance, each answering when the test says. */
const startup = vi.hoisted(() => ({
  read: Promise.withResolvers<AppearanceChoice | null>(),
  choices: new Array<AppearanceChoice>(),
  setChoiceFails: false,
  saveFails: false,
  saveThrows: false,
  saves: new Array<AppearanceChoice>(),
  warnings: new Array<string>(),
}))

vi.mock('electron', () => ({}))
vi.mock('../app-appearance-file', () => ({
  readSavedAppearance: () => startup.read.promise,
  existingInstallAppearance: () => Promise.resolve(null),
  saveAppearance: (_userData: string, choice: AppearanceChoice) => {
    if (startup.saveThrows) {
      startup.saveThrows = false
      throw new Error('The path could not be built.')
    }
    if (startup.saveFails) {
      startup.saveFails = false
      return Promise.reject(new Error('The disk went away.'))
    }
    startup.saves.push(choice)
    return Promise.resolve(true)
  },
}))
vi.mock('../app-windows', () => ({ rendererWindows: () => [] }))
vi.mock('../desktop-shell/window-appearance', () => ({
  windowAppearance: {
    setChoice: (choice: AppearanceChoice) => {
      if (startup.setChoiceFails) throw new Error('nativeTheme is not ready')
      startup.choices.push(choice)
    },
    drawsDark: () => true,
    onChanged: () => () => undefined,
    setBackgroundColor: () => undefined,
  },
}))
vi.mock('../logger', () => ({
  createLogger: () => ({
    warn: (message: string) => startup.warnings.push(message),
    info: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  }),
}))

const WAIT_MS = 20

async function loadAppearance() {
  vi.resetModules()
  return import('../app-appearance')
}

beforeEach(() => {
  startup.read = Promise.withResolvers()
  startup.choices.length = 0
  startup.setChoiceFails = false
  startup.saveFails = false
  startup.saveThrows = false
  startup.saves.length = 0
  startup.warnings.length = 0
})

/** Starts following Settings; the returned function publishes Settings with `choice`. */
async function followedSettings(appearance: Awaited<ReturnType<typeof loadAppearance>>) {
  const { publishSettingsStoreState } = await import('../store/authoritative-settings')
  appearance.followAppearanceSetting('/profile')
  return (choice: AppearanceChoice) =>
    publishSettingsStoreState(
      true,
      {
        ...DEFAULT_SETTINGS,
        appearancePreferences: { ...DEFAULT_SETTINGS.appearancePreferences, appearance: choice },
      },
      true,
    )
}

describe('the saved Appearance at start-up', () => {
  it('opens the window without it when the disk is slow, and draws it when it arrives', async () => {
    const appearance = await loadAppearance()

    await appearance.showSavedAppearance('/profile', WAIT_MS)
    expect(startup.choices).toEqual([])

    startup.read.resolve('light')
    await vi.waitFor(() => expect(startup.choices).toEqual(['light']))
  })

  it('logs a failure to draw it instead of failing the window', async () => {
    const appearance = await loadAppearance()
    startup.setChoiceFails = true
    startup.read.resolve('dark')

    await expect(appearance.showSavedAppearance('/profile', WAIT_MS)).resolves.toBeUndefined()

    expect(startup.warnings).toEqual(['The saved Appearance could not be shown'])
  })

  it('keeps saving the choice after a save that failed outright', async () => {
    const appearance = await loadAppearance()
    const settingsArrive = await followedSettings(appearance)

    startup.saveFails = true
    settingsArrive('light')
    await appearance.appearanceSavesSettledForTests()
    settingsArrive('dark')
    await appearance.appearanceSavesSettledForTests()

    expect(startup.saves).toEqual(['dark'])
    expect(startup.warnings).toContain('The Appearance could not be saved')
  })

  it('keeps saving the choice after a save that threw before it started', async () => {
    const appearance = await loadAppearance()
    const settingsArrive = await followedSettings(appearance)

    startup.saveThrows = true
    settingsArrive('light')
    await appearance.appearanceSavesSettledForTests()
    settingsArrive('dark')
    await appearance.appearanceSavesSettledForTests()

    expect(startup.saves).toEqual(['dark'])
    expect(startup.warnings).toContain('The Appearance could not be saved')
  })
})
