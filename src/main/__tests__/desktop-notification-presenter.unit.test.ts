import { SessionId } from '@shared/types/brand'
import type { DesktopNotification } from '@shared/types/desktop-notification'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'
import { fakeDesktopWindow } from './desktop-window.test-harness'

const shell = vi.hoisted(() => {
  const state: { focused: DesktopWindow | null } = { focused: null }
  return Object.assign(state, {
    setOverlayIcon: vi.fn(),
    showNotification: vi.fn(() => null),
    beep: vi.fn(),
  })
})
vi.mock('electron', () => ({}))
const environment = vi.hoisted(() => {
  const values: { OPENWAGGLE_AUTOMATION?: string } = {}
  return values
})
vi.mock('../env', () => ({ env: environment, getSafeChildEnv: () => ({}) }))
vi.mock('../desktop-shell/desktop-windows', () => ({
  desktopWindows: { focused: () => shell.focused, setOverlayIcon: shell.setOverlayIcon },
}))
vi.mock('../desktop-shell/system-notifications', () => ({
  systemNotifications: {
    isSupported: () => true,
    show: shell.showNotification,
    removeDelivered: vi.fn(),
  },
}))
vi.mock('../desktop-shell/os-shell', () => ({ osShell: { beep: shell.beep } }))
vi.mock('../desktop-shell/system-integration', () => ({
  systemIntegration: { setBadgeCount: vi.fn() },
}))

const PLAY_SOUND = 'desktop-notifications:play-sound'
/** Its category, Ready to read, plays `pop` by default; while focused it plays without showing. */
const READY_TO_READ = {
  id: 'session:session-1',
  revision: 1,
  target: { kind: 'session', sessionId: 'session-1' },
  category: 'ready-to-read',
  reason: 'completed',
  title: 'A Session',
  body: 'The run finished.',
  createdAt: 1,
  presentedBy: 'desktop',
} satisfies DesktopNotification

const loadAppWindows = () => import('../app-windows')
const loadPresenter = () => import('../desktop-notification-presenter')
let appWindows: Awaited<ReturnType<typeof loadAppWindows>>
let presenter: Awaited<ReturnType<typeof loadPresenter>>

function openWindows() {
  const main = fakeDesktopWindow()
  const pictureInPicture = fakeDesktopWindow()
  appWindows.registerMainWindow(main.window)
  return { main, pictureInPicture }
}

// The sound, the test notification and the Windows overlay used whichever window Electron listed
// first, or the focused one, which can be a Browser preview picture-in-picture viewer.
describe('Desktop notifications and the main window', () => {
  beforeEach(async () => {
    vi.resetModules()
    shell.focused = null
    shell.setOverlayIcon.mockReset()
    shell.showNotification.mockReset().mockReturnValue(null)
    shell.beep.mockReset()
    delete environment.OPENWAGGLE_AUTOMATION
    appWindows = await loadAppWindows()
    presenter = await loadPresenter()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('plays the sound in the main window while a window that is not a renderer window has focus', () => {
    const { main, pictureInPicture } = openWindows()
    shell.focused = pictureInPicture.window

    presenter.presentDesktopNotificationEvent({
      kind: 'desktop-notification-shown',
      notification: READY_TO_READ,
    })

    expect(main.sent).toEqual([[PLAY_SOUND, { sound: 'pop' }]])
    expect(pictureInPicture.sent).toEqual([])
    expect(shell.showNotification).not.toHaveBeenCalled()
  })

  it('plays no Notification sound in a hidden automation app', () => {
    environment.OPENWAGGLE_AUTOMATION = '1'
    const { main } = openWindows()

    presenter.presentDesktopNotificationEvent({
      kind: 'desktop-notification-shown',
      notification: READY_TO_READ,
    })
    presenter.sendTestDesktopNotification()

    // The native notification itself is refused by the Electron adapter, below this mock.
    expect(main.sent).toEqual([])
    expect(shell.beep).not.toHaveBeenCalled()
  })

  it.each([
    { focus: 'nothing has focus', focusesPictureInPicture: false, shown: true, beeps: false },
    {
      focus: 'a picture-in-picture viewer has focus',
      focusesPictureInPicture: true,
      shown: false,
      beeps: true,
    },
  ])(
    'uses the system sound when the main window has closed and $focus',
    ({ focusesPictureInPicture, shown, beeps }) => {
      const { main, pictureInPicture } = openWindows()
      main.close()
      shell.focused = focusesPictureInPicture ? pictureInPicture.window : null

      presenter.presentDesktopNotificationEvent({
        kind: 'desktop-notification-shown',
        notification: READY_TO_READ,
      })

      expect(main.sent).toEqual([])
      expect(pictureInPicture.sent).toEqual([])
      // Shown, the notification carries the system sound itself; otherwise the system beeps.
      expect(shell.showNotification.mock.calls).toEqual(
        shown ? [[expect.objectContaining({ silent: false }), expect.anything()]] : [],
      )
      expect(shell.beep).toHaveBeenCalledTimes(beeps ? 1 : 0)
    },
  )

  it('puts the Windows badge overlay on the main window', () => {
    vi.stubGlobal('process', { ...process, platform: 'win32' })
    const { main, pictureInPicture } = openWindows()
    shell.focused = pictureInPicture.window

    presenter.presentDesktopNotificationEvent({
      kind: 'desktop-notification-shown',
      notification: READY_TO_READ,
    })

    expect(shell.setOverlayIcon).toHaveBeenCalledExactlyOnceWith(
      main.window,
      expect.objectContaining({ pixels: expect.any(Buffer) }),
      '1 notification',
    )
  })

  // The overlay moved to the pop-out while the main window was closed, and stayed there when it
  // reopened.
  it('moves the Windows badge overlay with the main window, and clears the pop-out’s', () => {
    vi.stubGlobal('process', { ...process, platform: 'win32' })
    presenter.installDesktopNotificationPresenter({ revealWindow: vi.fn() })
    const { main } = openWindows()
    const popOut = fakeDesktopWindow()
    appWindows.registerPopOutWindow(popOut.window, SessionId('popped-out'))
    presenter.presentDesktopNotificationEvent({
      kind: 'desktop-notification-shown',
      notification: READY_TO_READ,
    })
    const badge = expect.objectContaining({ pixels: expect.any(Buffer) })

    main.close()
    expect(shell.setOverlayIcon).toHaveBeenLastCalledWith(popOut.window, badge, '1 notification')

    const reopened = fakeDesktopWindow()
    appWindows.registerMainWindow(reopened.window)
    expect(shell.setOverlayIcon.mock.calls.slice(-2)).toEqual([
      [popOut.window, null, ''],
      [reopened.window, badge, '1 notification'],
    ])
  })

  it('plays the test notification in the main window', () => {
    const { main, pictureInPicture } = openWindows()
    shell.focused = pictureInPicture.window

    presenter.sendTestDesktopNotification()

    expect(main.sent).toEqual([[PLAY_SOUND, { sound: 'chime' }]])
    expect(pictureInPicture.sent).toEqual([])
    expect(shell.showNotification).toHaveBeenCalledOnce()
  })
})
