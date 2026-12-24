import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AppearanceChoice } from '@shared/types/appearance-preferences'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopWindow, MainWindowRequest } from '../ports/desktop-shell/desktop-windows'
import { fakeDesktopWindow } from './desktop-window.test-harness'

/** The operating system and its windows, as Electron's `nativeTheme` and windows report them. */
const shell = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const state: {
    choice: 'system' | 'light' | 'dark'
    systemDark: boolean
    nextWindow: DesktopWindow | null
  } = { choice: 'system', systemDark: false, nextWindow: null }
  const changed = () => {
    for (const listener of listeners) listener()
  }
  return {
    state,
    listeners,
    backgrounds: new Map<number, string>(),
    requests: new Array<MainWindowRequest>(),
    windowAppearance: {
      setChoice: (choice: 'system' | 'light' | 'dark') => {
        state.choice = choice
        changed()
      },
      drawsDark: () => (state.choice === 'system' ? state.systemDark : state.choice === 'dark'),
      onChanged: (listener: () => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      setBackgroundColor: (window: { readonly id: number }, color: string) => {
        shell.backgrounds.set(window.id, color)
      },
    },
    /** The person switches the operating system to dark or light. */
    systemIsDark: (dark: boolean) => {
      state.systemDark = dark
      changed()
    },
  }
})

vi.mock('electron', () => ({}))
vi.mock('../desktop-shell/window-appearance', () => ({ windowAppearance: shell.windowAppearance }))
vi.mock('../desktop-shell/desktop-windows', () => ({
  desktopWindows: {
    openMainWindow: (request: MainWindowRequest) => {
      shell.requests.push(request)
      const window = shell.state.nextWindow
      if (!window) throw new Error('No window to open.')
      return window
    },
    destroy: () => undefined,
  },
}))
vi.mock('../desktop-shell/web-security', () => ({
  webSecurity: { guardEmbeddedFrames: () => undefined },
}))

const REQUEST = { appIconPath: '/icon.png', startupMark: () => undefined, openLink: () => {} }

async function loadModules() {
  vi.resetModules()
  return {
    appearance: await import('../app-appearance'),
    opening: await import('../app-window-opening'),
    settings: await import('../store/authoritative-settings'),
  }
}

let userData = ''
let modules: Awaited<ReturnType<typeof loadModules>>

/** The Session Host's Settings reach this process with `appearance` chosen. */
function settingsArrive(appearance: AppearanceChoice) {
  const settings = {
    ...DEFAULT_SETTINGS,
    appearancePreferences: { ...DEFAULT_SETTINGS.appearancePreferences, appearance },
  }
  modules.settings.publishSettingsStoreState(true, settings, true)
}

/** Opens the main window and answers the background it opened on. */
function openMainWindow() {
  const fake = fakeDesktopWindow()
  shell.state.nextWindow = fake.window
  modules.opening.openMainAppWindow(REQUEST)
  return { window: fake.window, openedOn: shell.requests.at(-1)?.backgroundColor }
}

function savedFile() {
  return path.join(userData, 'appearance.json')
}

/** The Session Host's database, or the desktop store from before the Host, full or a 0-byte leftover. */
async function makeDatabase(kind: 'session-host' | 'pre-host' | 'empty pre-host') {
  if (kind === 'empty pre-host') return writeFile(path.join(userData, 'openwaggle.db'), '')
  if (kind === 'pre-host') return writeFile(path.join(userData, 'openwaggle.db'), 'SQLite format 3')
  await mkdir(path.join(userData, 'session-host'))
  return writeFile(path.join(userData, 'session-host', 'session-host.sqlite'), '')
}

beforeEach(async () => {
  userData = await mkdtemp(path.join(tmpdir(), 'app-appearance-'))
  shell.state.choice = 'system'
  shell.state.systemDark = false
  shell.listeners.clear()
  shell.backgrounds.clear()
  shell.requests.length = 0
  modules = await loadModules()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await modules.appearance.appearanceSavesSettledForTests()
  await rm(userData, { recursive: true, force: true })
})

describe('the Appearance of the app windows', () => {
  it('opens each window on the chosen Appearance, and saves the choice for the next start', async () => {
    modules.appearance.followAppearanceSetting(userData)

    settingsArrive('light')
    expect(openMainWindow().openedOn).toBe('#ffffff')
    await vi.waitFor(async () =>
      expect(JSON.parse(await readFile(savedFile(), 'utf8'))).toEqual({ appearance: 'light' }),
    )

    settingsArrive('dark')
    expect(shell.state.choice).toBe('dark')
    expect(openMainWindow().openedOn).toBe('#141719')
    await vi.waitFor(async () =>
      expect(JSON.parse(await readFile(savedFile(), 'utf8'))).toEqual({ appearance: 'dark' }),
    )
  })

  it('saves the choice again with the next Settings when a save failed', async () => {
    // A directory where the file goes makes the save's rename fail.
    await mkdir(path.join(savedFile(), 'in-the-way'), { recursive: true })
    modules.appearance.followAppearanceSetting(userData)
    settingsArrive('light')
    await modules.appearance.appearanceSavesSettledForTests()

    await rm(savedFile(), { recursive: true })
    settingsArrive('light')
    await modules.appearance.appearanceSavesSettledForTests()

    expect(JSON.parse(await readFile(savedFile(), 'utf8'))).toEqual({ appearance: 'light' })
  })

  it('leaves the file on the last choice when the choice changes during a write', async () => {
    modules.appearance.followAppearanceSetting(userData)
    settingsArrive('light')
    await modules.appearance.appearanceSavesSettledForTests()

    settingsArrive('dark')
    settingsArrive('light')
    await modules.appearance.appearanceSavesSettledForTests()

    expect(JSON.parse(await readFile(savedFile(), 'utf8'))).toEqual({ appearance: 'light' })
  })

  it('follows the operating system under System, in windows already open', () => {
    modules.appearance.followAppearanceSetting(userData)
    settingsArrive('system')
    const { window, openedOn } = openMainWindow()
    expect(openedOn).toBe('#ffffff')

    shell.systemIsDark(true)

    expect(shell.backgrounds.get(window.id)).toBe('#141719')
  })

  it('opens the next start in the saved choice, before Settings arrive', async () => {
    await writeFile(savedFile(), JSON.stringify({ appearance: 'light' }))
    shell.state.systemDark = true

    await modules.appearance.showSavedAppearance(userData)

    expect(shell.state.choice).toBe('light')
    expect(openMainWindow().openedOn).toBe('#ffffff')
  })

  it.each([
    ['no saved choice', null],
    ['a damaged file', '{"appearance":"sepia"}'],
  ])('follows the operating system with %s', async (_case, contents) => {
    if (contents !== null) await writeFile(savedFile(), contents)
    shell.state.systemDark = true

    await modules.appearance.showSavedAppearance(userData)

    expect(shell.state.choice).toBe('system')
    expect(openMainWindow().openedOn).toBe('#141719')
  })

  it.each([
    ['an install from before the switch opens dark', 'session-host', 60_000, '#141719', 'dark'],
    [
      'a new install, whose Host made the database this start, follows the system',
      'session-host',
      -60_000,
      '#ffffff',
      'system',
    ],
    [
      'an install from before the Session Host, not yet moved, opens dark',
      'pre-host',
      60_000,
      '#141719',
      'dark',
    ],
    [
      'an empty store an older version left behind is no install, so it follows the system',
      'empty pre-host',
      60_000,
      '#ffffff',
      'system',
    ],
  ] as const)(
    'with no saved choice, %s',
    async (_case, database, startedAfterDatabaseMs, openedOn, choice) => {
      await makeDatabase(database)
      const processStartedAt = Date.now() + startedAfterDatabaseMs
      vi.spyOn(process, 'uptime').mockReturnValue((Date.now() - processStartedAt) / 1000)

      await modules.appearance.showSavedAppearance(userData)

      expect(shell.state.choice).toBe(choice)
      expect(openMainWindow().openedOn).toBe(openedOn)
    },
  )

  it('keeps Settings that arrive while the saved choice is read', async () => {
    await writeFile(savedFile(), JSON.stringify({ appearance: 'light' }))
    modules.appearance.followAppearanceSetting(userData)

    const reading = modules.appearance.showSavedAppearance(userData)
    settingsArrive('dark')
    await reading

    expect(shell.state.choice).toBe('dark')
  })
})
