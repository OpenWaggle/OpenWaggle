import { SessionId } from '@shared/types/brand'
import type { DesktopNotification } from '@shared/types/desktop-notification'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopWindow } from '../ports/desktop-shell/desktop-windows'
import { fakeDesktopWindow } from './desktop-window.test-harness'

/*
 * Decision 18 with a Session popped out: each window reports the Session it shows, the focused one
 * decides, one window plays the sound, and a click on the popped-out Session's notification brings
 * its pop-out forward without asking the main window.
 */
const shell = vi.hoisted(() => {
  const state: { focused: DesktopWindow | null } = { focused: null }
  return Object.assign(state, {
    showNotification: vi.fn(),
    requestOpenSessionLink: vi.fn(() => true),
    revealWindow: vi.fn(),
  })
})
vi.mock('electron', () => ({}))
vi.mock('../env', () => ({ env: {}, getSafeChildEnv: () => ({}) }))
vi.mock('../desktop-shell/desktop-windows', () => ({
  desktopWindows: { focused: () => shell.focused, setOverlayIcon: vi.fn() },
}))
vi.mock('../desktop-shell/system-notifications', () => ({
  systemNotifications: {
    isSupported: () => true,
    show: shell.showNotification,
    removeDelivered: vi.fn(),
  },
}))
vi.mock('../desktop-shell/os-shell', () => ({ osShell: { beep: vi.fn() } }))
vi.mock('../desktop-shell/system-integration', () => ({
  systemIntegration: { setBadgeCount: vi.fn() },
}))
vi.mock('../session-link-requests', () => ({
  requestOpenSessionLink: shell.requestOpenSessionLink,
}))

const POPPED_OUT = SessionId('popped-out')
const OTHER = SessionId('other')
const PLAY_SOUND = 'desktop-notifications:play-sound'

function readyToRead(sessionId: string) {
  const notification: DesktopNotification = {
    id: `session:${sessionId}`,
    revision: 1,
    target: { kind: 'session', sessionId },
    category: 'ready-to-read',
    reason: 'completed',
    title: 'A Session',
    body: 'The run finished.',
    createdAt: 1,
    presentedBy: 'desktop',
  }
  return notification
}

const load = async () => ({
  appWindows: await import('../app-windows'),
  audience: await import('../desktop-notification-audience'),
  presenter: await import('../desktop-notification-presenter'),
  access: await import('../session-pop-out-access'),
})
let modules: Awaited<ReturnType<typeof load>>

function openWindows() {
  const main = fakeDesktopWindow()
  const popOut = fakeDesktopWindow()
  const pictureInPicture = fakeDesktopWindow()
  modules.appWindows.registerMainWindow(main.window)
  modules.appWindows.registerPopOutWindow(popOut.window, POPPED_OUT)
  return { main, popOut, pictureInPicture }
}

beforeEach(async () => {
  vi.resetModules()
  shell.focused = null
  shell.showNotification.mockReset().mockReturnValue(null)
  shell.requestOpenSessionLink.mockClear()
  shell.revealWindow.mockClear()
  modules = await load()
  modules.presenter.installDesktopNotificationPresenter({ revealWindow: shell.revealWindow })
})

describe('the Session each window shows', () => {
  it('is the focused window’s, and a picture-in-picture viewer stands for the main window', () => {
    const { main, popOut, pictureInPicture } = openWindows()
    modules.audience.setWindowViewingSession(main.webContents, OTHER)
    modules.audience.setWindowViewingSession(popOut.webContents, POPPED_OUT)
    const viewing = () => modules.audience.desktopNotificationAudience().viewingSessionId

    shell.focused = popOut.window
    expect(viewing()).toBe(POPPED_OUT)
    shell.focused = main.window
    expect(viewing()).toBe(OTHER)
    shell.focused = pictureInPicture.window
    expect(viewing()).toBe(OTHER)
    shell.focused = null
    expect(modules.audience.desktopNotificationAudience()).toMatchObject({ focused: false })
  })

  it('is the pop-out’s own Session whatever its page says, and only renderer windows report', () => {
    const { popOut, pictureInPicture } = openWindows()
    shell.focused = popOut.window

    modules.audience.setWindowViewingSession(popOut.webContents, OTHER)
    expect(modules.audience.desktopNotificationAudience().viewingSessionId).toBe(POPPED_OUT)

    // Only renderer windows report.
    modules.audience.setWindowViewingSession(pictureInPicture.webContents, OTHER)
    shell.focused = pictureInPicture.window
    expect(modules.audience.desktopNotificationAudience().viewingSessionId).toBeNull()
  })

  it('is forgotten when the window’s page is destroyed', () => {
    const { main } = openWindows()
    modules.audience.setWindowViewingSession(main.webContents, OTHER)
    shell.focused = main.window

    // The page goes and the same window registers again, as a page that reports nothing yet.
    main.destroyPage()
    modules.appWindows.registerMainWindow(main.window)

    expect(modules.audience.desktopNotificationAudience().viewingSessionId).toBeNull()
  })

  // A reloaded page kept the Session its old page reported.
  it('is forgotten when the window’s page loads again, until the new page reports', () => {
    const { popOut } = openWindows()
    modules.audience.setWindowViewingSession(popOut.webContents, POPPED_OUT)
    shell.focused = popOut.window

    popOut.reload()
    expect(modules.audience.desktopNotificationAudience().viewingSessionId).toBeNull()

    modules.audience.setWindowViewingSession(popOut.webContents, POPPED_OUT)
    expect(modules.audience.desktopNotificationAudience().viewingSessionId).toBe(POPPED_OUT)
  })

  // The main window's page reached Node's limit of ten `destroyed` listeners.
  it('adds no `destroyed` listener of its own to a window’s page', () => {
    const { main, popOut } = openWindows()
    for (const sessionId of [OTHER, POPPED_OUT, null]) {
      modules.audience.setWindowViewingSession(main.webContents, sessionId)
      modules.audience.setWindowViewingSession(popOut.webContents, sessionId)
    }
    expect(main.destroyedListeners()).toBe(1)
    expect(popOut.destroyedListeners()).toBe(1)
  })
})

describe('the sound of a notification', () => {
  it('plays once, in the focused window', () => {
    const { main, popOut } = openWindows()
    shell.focused = popOut.window

    modules.presenter.presentDesktopNotificationEvent({
      kind: 'desktop-notification-shown',
      notification: readyToRead(OTHER),
    })

    expect(popOut.sent).toEqual([[PLAY_SOUND, { sound: 'pop' }]])
    expect(main.sent).toEqual([])
  })

  it('plays in the pop-out when the main window has closed and nothing has focus', () => {
    const { main, popOut } = openWindows()
    main.close()

    modules.presenter.presentDesktopNotificationEvent({
      kind: 'desktop-notification-shown',
      notification: readyToRead(OTHER),
    })

    expect(popOut.sent).toEqual([[PLAY_SOUND, { sound: 'pop' }]])
  })
})

describe('a click on a notification', () => {
  function clickShown(sessionId: string) {
    modules.presenter.presentDesktopNotificationEvent({
      kind: 'desktop-notification-shown',
      notification: readyToRead(sessionId),
    })
    const handlers: unknown = shell.showNotification.mock.calls.at(-1)?.[1]
    const onClick: unknown = Reflect.get(Object(handlers), 'onClick')
    if (typeof onClick !== 'function') throw new Error('No notification was shown.')
    onClick()
  }

  it('brings the pop-out forward for its Session, and asks the main window for nothing', () => {
    openWindows()
    const focusSession = vi.fn((sessionId: string) => sessionId === POPPED_OUT)
    modules.access.installSessionPopOutAccess({
      expectUserRemoval: vi.fn(),
      settleUserRemoval: vi.fn(),
      discardSession: vi.fn(async () => undefined),
      sessionDeleted: vi.fn(async () => undefined),
      focusSession,
      quitCancelled: vi.fn(),
    })

    clickShown(POPPED_OUT)
    expect(focusSession).toHaveBeenCalledExactlyOnceWith(POPPED_OUT)
    expect(shell.requestOpenSessionLink).not.toHaveBeenCalled()
    expect(shell.revealWindow).not.toHaveBeenCalled()

    clickShown(OTHER)
    expect(shell.requestOpenSessionLink).toHaveBeenCalledOnce()
    expect(shell.revealWindow).toHaveBeenCalledOnce()
  })
})
