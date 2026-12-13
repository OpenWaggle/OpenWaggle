import { SessionId } from '@shared/types/brand'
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

  it('counts the Session pop-out as a renderer window with its own role and Session', () => {
    const main = fakeDesktopWindow()
    const popOut = fakeDesktopWindow()
    appWindows.registerMainWindow(main.window)
    appWindows.registerPopOutWindow(popOut.window, SessionId('session-1'))

    expect(appWindows.popOutWindow()).toEqual({
      window: popOut.window,
      sessionId: SessionId('session-1'),
    })
    expect(appWindows.rendererWindows()).toEqual([main.window, popOut.window])
    expect(appWindows.windowRoleOf(main.webContents)).toEqual({ kind: 'main' })
    expect(appWindows.windowRoleOf(popOut.webContents)).toEqual({
      kind: 'pop-out',
      sessionId: SessionId('session-1'),
    })
    expect(appWindows.windowRoleOf(fakeDesktopWindow().webContents)).toBeNull()
  })

  it('drops the pop-out when its page is destroyed and keeps the main window', () => {
    const main = fakeDesktopWindow()
    const popOut = fakeDesktopWindow()
    appWindows.registerMainWindow(main.window)
    appWindows.registerPopOutWindow(popOut.window, SessionId('session-1'))

    popOut.close()

    expect(appWindows.popOutWindow()).toBeNull()
    expect(appWindows.rendererWindows()).toEqual([main.window])
  })

  it('keeps a pop-out that opened after the one being destroyed', () => {
    const first = fakeDesktopWindow()
    const second = fakeDesktopWindow()
    appWindows.registerPopOutWindow(first.window, SessionId('session-1'))
    appWindows.registerPopOutWindow(second.window, SessionId('session-2'))

    first.close()

    expect(appWindows.popOutWindow()?.sessionId).toBe(SessionId('session-2'))
  })

  // A crashed pop-out stays until its close ends; events sent to it meanwhile made Electron warn
  // that its frame was disposed.
  it('sends app events to no page whose renderer is gone, until it loads again', async () => {
    const main = fakeDesktopWindow()
    const popOut = fakeDesktopWindow()
    appWindows.registerMainWindow(main.window)
    appWindows.registerPopOutWindow(popOut.window, SessionId('popped-out'))
    const { broadcastToWindows } = await import('../utils/broadcast')

    popOut.crash()
    broadcastToWindows('session-pop-out:changed', { sessionId: null })

    expect(main.sent).toEqual([['session-pop-out:changed', { sessionId: null }]])
    expect(popOut.sent).toEqual([])
    // Still the pop-out, so its close can find and destroy it.
    expect(appWindows.popOutWindow()?.window).toBe(popOut.window)

    popOut.reload()
    expect(appWindows.rendererWindows()).toEqual([main.window, popOut.window])
  })
})
