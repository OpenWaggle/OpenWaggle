import { SessionId } from '@shared/types/brand'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppWindowRequest } from '../app-window-opening'
import type { DesktopWindow, MainWindowRequest } from '../ports/desktop-shell/desktop-windows'
import { fakeDesktopWindow } from './desktop-window.test-harness'

const shell = vi.hoisted(() => {
  const state: { focused: DesktopWindow | null } = { focused: null }
  return Object.assign(state, {
    openMainWindow: vi.fn<() => DesktopWindow>(),
    focus: vi.fn(),
    guardEmbeddedFrames: vi.fn(),
  })
})
vi.mock('electron', () => ({}))
vi.mock('../env', () => ({ env: {}, getSafeChildEnv: () => ({}) }))
vi.mock('../desktop-shell/desktop-windows', () => ({
  desktopWindows: {
    openMainWindow: shell.openMainWindow,
    focused: () => shell.focused,
    focus: shell.focus,
  },
}))
vi.mock('../desktop-shell/web-security', () => ({
  webSecurity: { guardEmbeddedFrames: shell.guardEmbeddedFrames },
}))
// Windows open on the dark background (`app-appearance.ts`).
vi.mock('../desktop-shell/window-appearance', () => ({
  windowAppearance: { drawsDark: () => true },
}))

const REQUEST = {
  appIconPath: '/app/icon.png',
  startupMark: () => undefined,
  openLink: () => undefined,
} satisfies AppWindowRequest<MainWindowRequest>

const loadAppWindows = () => import('../app-windows')
const loadLifecycle = () => import('../main-window-lifecycle')
let appWindows: Awaited<ReturnType<typeof loadAppWindows>>
let lifecycle: ReturnType<Awaited<ReturnType<typeof loadLifecycle>>['createMainWindowLifecycle']>
let opened: ReturnType<typeof fakeDesktopWindow>[] = []

beforeEach(async () => {
  vi.resetModules()
  shell.focused = null
  shell.focus.mockReset()
  shell.guardEmbeddedFrames.mockReset()
  opened = []
  shell.openMainWindow.mockReset().mockImplementation(() => {
    const window = fakeDesktopWindow()
    opened.push(window)
    return window.window
  })
  appWindows = await loadAppWindows()
  lifecycle = (await loadLifecycle()).createMainWindowLifecycle(REQUEST)
})

it('opens the main window at startup with the embedded frame guard', () => {
  lifecycle.openAtStartup()

  expect(shell.openMainWindow).toHaveBeenCalledExactlyOnceWith({
    ...REQUEST,
    backgroundColor: '#141719',
  })
  expect(appWindows.mainWindow()).toBe(opened[0]?.window)
  expect(shell.guardEmbeddedFrames).toHaveBeenCalledExactlyOnceWith(opened[0]?.webContents)
})

// `reveal` serves a second launch, a Session link and a notification click; `activate` a Dock
// click. Both used to count every window, so any other window still open kept a closed main window
// from coming back.
// A reopen through `reveal` (Return to app from the pop-out among them) comes in front of other
// apps once ready; a Dock click's system activation does that for `activate`.
describe.each([
  { entry: 'reveal', focusesOpenMainWindow: true, reopens: { ...REQUEST, comesForward: true } },
  { entry: 'activate', focusesOpenMainWindow: false, reopens: REQUEST },
] as const)('$entry', ({ entry, focusesOpenMainWindow, reopens }) => {
  it('opens nothing before startup has opened the main window, and focuses nothing', () => {
    lifecycle[entry]()

    expect(shell.openMainWindow).not.toHaveBeenCalled()
    expect(shell.focus).not.toHaveBeenCalled()
  })

  it('opens no second window while the main window is open', () => {
    lifecycle.openAtStartup()

    lifecycle[entry]()

    expect(shell.openMainWindow).toHaveBeenCalledOnce()
    expect(shell.focus.mock.calls).toEqual(focusesOpenMainWindow ? [[opened[0]?.window]] : [])
  })

  it.each([
    { otherWindow: 'no other window is open', popupOpen: false },
    { otherWindow: 'a window nobody registered has focus', popupOpen: true },
  ])('opens the main window again after it closed when $otherWindow', ({ popupOpen }) => {
    lifecycle.openAtStartup()
    opened[0]?.close()
    const popup = fakeDesktopWindow()
    shell.focused = popupOpen ? popup.window : null

    lifecycle[entry]()

    expect(shell.openMainWindow).toHaveBeenCalledTimes(2)
    expect(shell.openMainWindow).toHaveBeenLastCalledWith({
      ...reopens,
      backgroundColor: '#141719',
    })
    expect(appWindows.mainWindow()).toBe(opened[1]?.window)
    expect(appWindows.isRendererWindow(popup.window)).toBe(false)
    expect(shell.focus).not.toHaveBeenCalled()
  })

  // Decision 8: a Session pop-out is no main window; it stays as it is, unfocused.
  it('opens the main window again while a Session pop-out is open, and leaves the pop-out', () => {
    lifecycle.openAtStartup()
    const popOut = fakeDesktopWindow()
    appWindows.registerPopOutWindow(popOut.window, SessionId('popped-out'))
    opened[0]?.close()
    shell.focused = popOut.window

    lifecycle[entry]()

    expect(shell.openMainWindow).toHaveBeenCalledTimes(2)
    expect(appWindows.mainWindow()).toBe(opened[1]?.window)
    expect(appWindows.popOutWindow()?.window).toBe(popOut.window)
    expect(shell.focus).not.toHaveBeenCalled()
  })
})
