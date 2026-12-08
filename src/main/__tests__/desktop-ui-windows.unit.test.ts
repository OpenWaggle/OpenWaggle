import { beforeEach, describe, expect, it, vi } from 'vitest'

const shell = vi.hoisted(() => {
  const state: { focused: DesktopWindow | null } = { focused: null }
  return Object.assign(state, { focus: vi.fn() })
})
vi.mock('electron', () => ({}))
vi.mock('../env', () => ({ env: {}, getSafeChildEnv: () => ({}) }))
vi.mock('../desktop-shell/desktop-windows', () => ({
  desktopWindows: { focused: () => shell.focused, focus: shell.focus },
}))

import { registerMainWindow } from '../app-windows'
import { focusExistingWindow, getFocusedRendererWindow } from '../desktop-ui'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'
import { fakeDesktopWindow } from './desktop-window.test-harness'

// A later launch, a Session link or a notification click focused whichever window Electron listed
// first. Electron lists the newest window first, so while a Browser preview picture-in-picture
// viewer or popup was open, that window came forward instead of the main window.
describe('the desktop UI and the main window', () => {
  beforeEach(() => {
    shell.focused = null
    shell.focus.mockReset()
  })

  it('focuses the main window, and no other window once it has closed', () => {
    const main = fakeDesktopWindow()
    registerMainWindow(main.window)

    focusExistingWindow()
    expect(shell.focus).toHaveBeenCalledExactlyOnceWith(main.window)

    main.close()
    focusExistingWindow()
    expect(shell.focus).toHaveBeenCalledOnce()
  })

  it('reports a focused window as a renderer window only when it is one', () => {
    const main = fakeDesktopWindow()
    const pictureInPicture = fakeDesktopWindow()
    registerMainWindow(main.window)

    shell.focused = pictureInPicture.window
    expect(getFocusedRendererWindow()).toBeNull()

    shell.focused = main.window
    expect(getFocusedRendererWindow()).toBe(main.window)
  })
})
