import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDesktopWindow } from './desktop-window.test-harness'

const loadAppWindows = () => import('../app-windows')
let appWindows: Awaited<ReturnType<typeof loadAppWindows>>

describe('app windows', () => {
  beforeEach(async () => {
    vi.resetModules()
    appWindows = await loadAppWindows()
  })

  it('has no main window until startup registers one', () => {
    expect(appWindows.mainWindow()).toBeNull()
    expect(appWindows.rendererWindows()).toEqual([])

    const main = fakeDesktopWindow()
    appWindows.registerMainWindow(main.window)

    expect(appWindows.mainWindow()).toBe(main.window)
    expect(appWindows.rendererWindows()).toEqual([main.window])
  })

  it('drops the main window when its page is destroyed', () => {
    const main = fakeDesktopWindow()
    appWindows.registerMainWindow(main.window)

    main.close()

    expect(appWindows.mainWindow()).toBeNull()
    expect(appWindows.rendererWindows()).toEqual([])
    expect(appWindows.isRendererWindow(main.window)).toBe(false)
  })

  it('takes the main window opened again, and the closed one cannot drop it', () => {
    const first = fakeDesktopWindow()
    const reopened = fakeDesktopWindow()
    appWindows.registerMainWindow(first.window)
    appWindows.registerMainWindow(reopened.window)

    // The first window's page can report its destruction after the new window registered.
    first.close()

    expect(appWindows.mainWindow()).toBe(reopened.window)
    expect(appWindows.rendererWindows()).toEqual([reopened.window])
  })

  // A Browser preview picture-in-picture viewer used to receive every broadcast, streamed
  // deltas included, and, as the newest window Electron listed, to be focused in place of the
  // main window.
  it('leaves out a window nobody registered, such as a picture-in-picture viewer', () => {
    const main = fakeDesktopWindow()
    const pictureInPicture = fakeDesktopWindow()
    appWindows.registerMainWindow(main.window)

    expect(appWindows.isRendererWindow(main.window)).toBe(true)
    expect(appWindows.isRendererWindow(pictureInPicture.window)).toBe(false)
    expect(appWindows.rendererWindows()).toEqual([main.window])
  })
})
