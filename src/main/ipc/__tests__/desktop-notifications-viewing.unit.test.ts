import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDesktopWindow } from '../../__tests__/desktop-window.test-harness'
import { registerMainWindow, registerPopOutWindow } from '../../app-windows'
import type { DesktopWindow } from '../../ports/desktop-shell/desktop-windows'
import type { RendererSurface } from '../../ports/desktop-shell/renderer-surfaces'
import { required } from '../../test-support/required'

/*
 * `desktop-notifications:set-viewing-session` through its handler, into the real notification
 * audience. Only a renderer window reports, checked before anything it sent is decoded.
 */
const fakes = vi.hoisted(() => {
  const focus: { window: DesktopWindow | null } = { window: null }
  return {
    listeners: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
    decoded: vi.fn(),
    focus,
  }
})

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn(),
    on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) =>
      fakes.listeners.set(channel, listener),
  },
}))
vi.mock('../../gui-runtime', () => ({
  runGuiEffect: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromise(effect),
  runGuiEffectExit: (effect: Effect.Effect<unknown, unknown>) => Effect.runPromiseExit(effect),
}))
vi.mock('../../desktop-notification-presenter', () => ({
  desktopNotificationPermissionStatus: vi.fn(),
  requestDesktopNotificationPermission: vi.fn(),
  sendTestDesktopNotification: vi.fn(),
}))
// The window with keyboard focus, which only Electron knows, at the desktop shell's port.
vi.mock('../../desktop-shell/desktop-windows', () => ({
  desktopWindows: { focused: () => fakes.focus.window },
}))
vi.mock('../../application/settings-operations', () => ({ getSettingsOperation: vi.fn() }))
// Every decode the handler makes is recorded, so a test sees whether it decoded at all. A counting
// Proxy argument cannot show it: the Session id is a string, whose decode reads no property.
vi.mock('@shared/schema', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/schema')>()
  return {
    ...actual,
    SchemaParse: {
      ...actual.SchemaParse,
      decodeUnknownEffect: (
        ...schema: Parameters<typeof actual.SchemaParse.decodeUnknownEffect>
      ) => {
        const decode = actual.SchemaParse.decodeUnknownEffect(...schema)
        return (input: unknown) => {
          fakes.decoded(input)
          return decode(input)
        }
      },
    },
  }
})

const { registerDesktopNotificationsHandlers } = await import('../desktop-notifications-handler')
const { desktopNotificationAudience } = await import('../../desktop-notification-audience')
registerDesktopNotificationsHandlers()

function report(sender: RendererSurface, sessionId: unknown) {
  const listener = required(
    fakes.listeners.get('desktop-notifications:set-viewing-session'),
    'set-viewing-session listener',
  )
  listener({ sender }, sessionId)
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** The windows a test opened; closing one destroys its page, which the registry forgets. */
const opened: ReturnType<typeof fakeDesktopWindow>[] = []

function openWindow() {
  const fake = fakeDesktopWindow()
  opened.push(fake)
  return fake
}

/** The Session a notification's focus rule sees in `fake`, with that window focused. */
function viewingIn(fake: ReturnType<typeof fakeDesktopWindow>) {
  fakes.focus.window = fake.window
  return desktopNotificationAudience().viewingSessionId
}

beforeEach(() => {
  fakes.decoded.mockClear()
  fakes.focus.window = null
})

afterEach(() => {
  for (const fake of opened.splice(0)) fake.close()
})

describe('a window reports the Session it shows', () => {
  it('is recorded for a renderer window, as a Session or none', async () => {
    const main = openWindow()
    registerMainWindow(main.window)

    await report(main.webContents, 'session-1')
    expect(viewingIn(main)).toBe(SessionId('session-1'))

    await report(main.webContents, null)
    expect(viewingIn(main)).toBeNull()
  })

  // The focused window is read at the desktop shell's port: a pop-out reads as itself, and a window
  // with no app page, as a picture-in-picture viewer, stands for the main window.
  it('is read from the focused renderer window, or the main window for another', async () => {
    const main = openWindow()
    registerMainWindow(main.window)
    const popOut = openWindow()
    registerPopOutWindow(popOut.window, SessionId('session-2'))
    await report(main.webContents, 'session-1')
    await report(popOut.webContents, 'session-2')

    expect([viewingIn(main), viewingIn(popOut), viewingIn(openWindow())]).toEqual([
      SessionId('session-1'),
      SessionId('session-2'),
      SessionId('session-1'),
    ])
  })

  it('is ignored from a window that is not a renderer window, whatever it sent', async () => {
    const main = openWindow()
    registerMainWindow(main.window)
    const pictureInPicture = openWindow()

    await report(pictureInPicture.webContents, 'session-1')
    await report(pictureInPicture.webContents, 42)

    expect(fakes.decoded).not.toHaveBeenCalled()
    expect(viewingIn(main)).toBeNull()
  })

  it('is ignored when what a renderer window sent is not a Session id', async () => {
    const popOut = openWindow()
    registerPopOutWindow(popOut.window, SessionId('s'))

    await report(popOut.webContents, 42)
    await report(popOut.webContents, 'x'.repeat(100_000))

    expect(fakes.decoded).toHaveBeenCalledTimes(2)
    expect(viewingIn(popOut)).toBeNull()
  })
})
