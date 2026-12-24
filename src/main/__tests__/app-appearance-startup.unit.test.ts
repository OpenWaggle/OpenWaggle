import type { AppearanceChoice } from '@shared/types/appearance-preferences'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The saved-choice file and the native Appearance, each answering when the test says. */
const startup = vi.hoisted(() => ({
  read: Promise.withResolvers<AppearanceChoice | null>(),
  choices: new Array<AppearanceChoice>(),
  setChoiceFails: false,
  warnings: new Array<string>(),
}))

vi.mock('electron', () => ({}))
vi.mock('../app-appearance-file', () => ({
  readSavedAppearance: () => startup.read.promise,
  existingInstallAppearance: () => Promise.resolve(null),
  saveAppearance: () => Promise.resolve(true),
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
  startup.warnings.length = 0
})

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
})
