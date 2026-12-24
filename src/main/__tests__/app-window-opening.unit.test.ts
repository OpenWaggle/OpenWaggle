import { SessionId } from '@shared/types/brand'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'
import { fakeDesktopWindow } from './desktop-window.test-harness'

const shell = vi.hoisted(() => ({
  openMainWindow: vi.fn<() => DesktopWindow>(),
  openPopOutWindow: vi.fn<() => DesktopWindow>(),
  destroy: vi.fn<(window: DesktopWindow) => void>(),
  guardEmbeddedFrames: vi.fn(),
}))
vi.mock('electron', () => ({}))
vi.mock('../desktop-shell/desktop-windows', () => ({
  desktopWindows: {
    openMainWindow: shell.openMainWindow,
    openPopOutWindow: shell.openPopOutWindow,
    destroy: shell.destroy,
  },
}))
vi.mock('../desktop-shell/web-security', () => ({
  webSecurity: { guardEmbeddedFrames: shell.guardEmbeddedFrames },
}))
// Windows open on the dark background (`app-appearance.ts`).
vi.mock('../desktop-shell/window-appearance', () => ({
  windowAppearance: { drawsDark: () => true },
}))

const loadModules = async () => ({
  opening: await import('../app-window-opening'),
  appWindows: await import('../app-windows'),
})

describe('opening app windows', () => {
  beforeEach(() => {
    vi.resetModules()
    shell.guardEmbeddedFrames.mockReset()
    shell.destroy.mockReset()
  })

  it('registers the main window and confines its embedded frames', async () => {
    const { opening, appWindows } = await loadModules()
    const main = fakeDesktopWindow()
    shell.openMainWindow.mockReturnValueOnce(main.window)

    opening.openMainAppWindow({
      appIconPath: '/icon.png',
      startupMark: () => undefined,
      openLink: () => undefined,
    })

    expect(appWindows.mainWindow()).toBe(main.window)
    expect(shell.guardEmbeddedFrames).toHaveBeenCalledExactlyOnceWith(main.webContents)
  })

  // The pop-out's inline visualizations and MCP App frames are confined too.
  it('registers a Session pop-out with its Session and confines its embedded frames', async () => {
    const { opening, appWindows } = await loadModules()
    const popOut = fakeDesktopWindow()
    shell.openPopOutWindow.mockReturnValueOnce(popOut.window)

    opening.openPopOutAppWindow({
      sessionId: SessionId('session-1'),
      appIconPath: '/icon.png',
      openLink: () => undefined,
      bounds: { x: 0, y: 0, width: 420, height: 600 },
    })

    expect(appWindows.popOutWindow()).toEqual({
      window: popOut.window,
      sessionId: SessionId('session-1'),
    })
    expect(shell.guardEmbeddedFrames).toHaveBeenCalledExactlyOnceWith(popOut.webContents)
  })

  // A pop-out whose frames cannot be confined is not left open and unannounced.
  it('destroys a window whose embedded frames cannot be confined', async () => {
    const { opening, appWindows } = await loadModules()
    const popOut = fakeDesktopWindow()
    shell.openPopOutWindow.mockReturnValueOnce(popOut.window)
    shell.destroy.mockImplementationOnce(() => popOut.close())
    shell.guardEmbeddedFrames.mockImplementationOnce(() => {
      throw new Error('no frames')
    })

    expect(() =>
      opening.openPopOutAppWindow({
        sessionId: SessionId('session-1'),
        appIconPath: '/icon.png',
        openLink: () => undefined,
        bounds: { x: 0, y: 0, width: 420, height: 600 },
      }),
    ).toThrow('no frames')

    expect(shell.destroy).toHaveBeenCalledExactlyOnceWith(popOut.window)
    expect(appWindows.popOutWindow()).toBeNull()
  })
})
