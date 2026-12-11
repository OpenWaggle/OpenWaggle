import { SessionId } from '@shared/types/brand'
import { windowRoleFromRendererArguments } from '@shared/window-role-argument'
import { expect, vi } from 'vitest'
import { definePortContract } from './port-contract'
import type {
  DesktopWindow,
  DesktopWindowsShape,
  PopOutWindowRequest,
  WindowBounds,
} from '../../desktop-windows'
import { AUTOMATION_BLOCKED } from './automation'

const POP_OUT: PopOutWindowRequest = {
  sessionId: SessionId('session-1'),
  appIconPath: '/app/icon.png',
  openLink: () => undefined,
  bounds: { x: 1200, y: 500, width: 480, height: 640 },
}

export interface DesktopWindowsContractHarness {
  readonly subject: DesktopWindowsShape
  /** A window the app opened through its own (adapter-internal) path, initially hidden. */
  readonly openWindow: () => DesktopWindow
  readonly isVisible: (window: DesktopWindow) => boolean
  readonly minimize: (window: DesktopWindow) => void
  readonly maximize: (window: DesktopWindow) => void
  readonly enterAutomation: () => void
  /** Whether the window stays above other apps' windows. */
  readonly isAlwaysOnTop: (window: DesktopWindow) => boolean
  /** The arguments the window's page is started with, which its preload reads. */
  readonly rendererArguments: (window: DesktopWindow) => readonly string[]
  /** The window's page finished loading, as the shell reports it. */
  readonly finishLoading: (window: DesktopWindow) => void
  /** The system session is ending: Windows logs off, restarts or shuts down. */
  readonly endSystemSession: (window: DesktopWindow) => void
  /** Windows asks whether the session may end; the user can still cancel it. */
  readonly askToEndSystemSession: (window: DesktopWindow) => void
  /** The user moves or resizes the window. */
  readonly moveWindow: (window: DesktopWindow, bounds: WindowBounds) => void
  /** The displays' work areas, the primary display's first. */
  readonly setDisplays: (workAreas: readonly WindowBounds[]) => void
}

export const desktopWindowsContract = definePortContract<DesktopWindowsContractHarness>(
  'DesktopWindows',
  {
    'finds the window of a page': async ({ subject, openWindow }) => {
      openWindow()
      const second = openWindow()
      expect(subject.fromSurface(second.webContents)?.id).toBe(second.id)
    },

    'reveals, restores and focuses a window': async ({
      subject,
      openWindow,
      isVisible,
      minimize,
    }) => {
      const window = openWindow()
      subject.revealInactive(window)
      expect(isVisible(window)).toBe(true)
      minimize(window)
      subject.focus(window)
      expect(subject.focused()?.id).toBe(window.id)
    },

    'never shows or focuses a window under automation': async ({
      subject,
      openWindow,
      isVisible,
      enterAutomation,
    }) => {
      const window = openWindow()
      enterAutomation()
      expect(() => subject.reveal(window)).toThrow(expect.objectContaining(AUTOMATION_BLOCKED))
      expect(() => subject.revealInactive(window)).toThrow(
        expect.objectContaining(AUTOMATION_BLOCKED),
      )
      expect(() => subject.focus(window)).toThrow(expect.objectContaining(AUTOMATION_BLOCKED))
      expect(() =>
        subject.setOverlayIcon(window, { pixels: Buffer.alloc(4), width: 1, height: 1 }, 'one'),
      ).not.toThrow()
      expect(isVisible(window)).toBe(false)
    },

    'opens a Session pop-out above other windows that tells its page the Session': async ({
      subject,
      isAlwaysOnTop,
      rendererArguments,
    }) => {
      const window = subject.openPopOutWindow(POP_OUT)

      expect(isAlwaysOnTop(window)).toBe(true)
      expect(windowRoleFromRendererArguments(rendererArguments(window))).toEqual({
        kind: 'pop-out',
        sessionId: POP_OUT.sessionId,
      })
    },

    'shows the Session pop-out with focus once its page is ready': async ({
      subject,
      isVisible,
      finishLoading,
    }) => {
      const window = subject.openPopOutWindow(POP_OUT)
      expect(isVisible(window)).toBe(false)

      finishLoading(window)

      expect(isVisible(window)).toBe(true)
      expect(subject.focused()?.id).toBe(window.id)
    },

    'never shows a Session pop-out under automation': async ({
      subject,
      isVisible,
      finishLoading,
      enterAutomation,
    }) => {
      enterAutomation()
      const window = subject.openPopOutWindow(POP_OUT)

      finishLoading(window)

      expect(isVisible(window)).toBe(false)
      expect(subject.focused()).toBeNull()
      expect(() => subject.focus(window)).toThrow(expect.objectContaining(AUTOMATION_BLOCKED))
    },

    'closes a window and its page': async ({ subject, openWindow }) => {
      const window = openWindow()

      subject.close(window)

      expect(window.isDestroyed()).toBe(true)
      expect(window.webContents.isDestroyed()).toBe(true)
      expect(subject.fromSurface(window.webContents)).toBeNull()
    },

    'keeps a held window open until it is destroyed': async ({ subject, openWindow }) => {
      const window = openWindow()
      const asked: string[] = []
      subject.holdClose(window, () => {
        asked.push('asked')
        return 'hold'
      })

      subject.close(window)

      expect(asked).toEqual(['asked'])
      expect(window.isDestroyed()).toBe(false)

      subject.destroy(window)

      expect(asked).toEqual(['asked'])
      expect(window.isDestroyed()).toBe(true)
      expect(window.webContents.isDestroyed()).toBe(true)
    },

    'closes a window whose hold lets it close, or that no longer holds': async ({
      subject,
      openWindow,
    }) => {
      const letGo = openWindow()
      subject.holdClose(letGo, () => 'close')
      subject.close(letGo)
      expect(letGo.isDestroyed()).toBe(true)

      const released = openWindow()
      const stopHolding = subject.holdClose(released, () => 'hold')
      stopHolding()
      subject.close(released)
      expect(released.isDestroyed()).toBe(true)
    },

    'holds no close once the system session ends': async ({
      subject,
      openWindow,
      endSystemSession,
    }) => {
      const window = openWindow()
      const asked: string[] = []
      subject.holdClose(window, () => {
        asked.push('asked')
        return 'hold'
      })

      endSystemSession(window)
      subject.close(window)

      expect(asked).toEqual([])
      expect(window.isDestroyed()).toBe(true)
    },

    // A log-off the user cancels does not stop the window holding for good.
    'holds closes again once a session end the user may cancel has passed': async ({
      subject,
      openWindow,
      askToEndSystemSession,
    }) => {
      vi.useFakeTimers()
      try {
        const window = openWindow()
        const asked: string[] = []
        subject.holdClose(window, () => {
          asked.push('asked')
          return 'hold'
        })

        askToEndSystemSession(window)
        vi.advanceTimersByTime(60_000)
        subject.close(window)

        expect(asked).toEqual(['asked'])
        expect(window.isDestroyed()).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    },

    'lets the closes of an ending session through while it ends': async ({
      subject,
      openWindow,
      askToEndSystemSession,
    }) => {
      const window = openWindow()
      subject.holdClose(window, () => 'hold')

      askToEndSystemSession(window)
      subject.close(window)

      expect(window.isDestroyed()).toBe(true)
    },

    'opens a Session pop-out where it is asked, and tells where the user moves it': async ({
      subject,
      moveWindow,
    }) => {
      const window = subject.openPopOutWindow(POP_OUT)
      expect(subject.boundsOf(window)).toEqual(POP_OUT.bounds)
      const moves: (WindowBounds | null)[] = []
      const stop = subject.onBoundsChanged(window, () => moves.push(subject.boundsOf(window)))

      const moved = { x: 40, y: 60, width: 500, height: 700 }
      moveWindow(window, moved)
      stop()
      moveWindow(window, POP_OUT.bounds)

      expect(moves.at(-1)).toEqual(moved)
      expect(moves.every((bounds) => bounds !== null && bounds.x === 40)).toBe(true)
    },

    // A maximized or minimized window's place is not the one to open at.
    'has a resting place only in its normal state': async ({
      subject,
      moveWindow,
      minimize,
      maximize,
    }) => {
      const window = subject.openPopOutWindow(POP_OUT)
      const moved = { x: 40, y: 60, width: 500, height: 700 }
      moveWindow(window, moved)
      expect(subject.restingBoundsOf(window)).toEqual(moved)

      maximize(window)
      expect(subject.restingBoundsOf(window)).toBeNull()

      const other = subject.openPopOutWindow(POP_OUT)
      minimize(other)
      expect(subject.restingBoundsOf(other)).toBeNull()
      subject.destroy(other)
      expect(subject.restingBoundsOf(other)).toBeNull()
    },

    'lists the work area of each display, the primary display first': async ({
      subject,
      setDisplays,
    }) => {
      const primary = { x: 0, y: 25, width: 1440, height: 875 }
      const side = { x: 1440, y: 0, width: 1920, height: 1040 }
      setDisplays([primary, side])

      expect(subject.displayWorkAreas()).toEqual([primary, side])
    },

    // A window already gone is never looked up again.
    'answers for a destroyed window without touching it': async ({ subject, openWindow }) => {
      const window = openWindow()
      const stop = subject.onBoundsChanged(window, () => undefined)
      subject.destroy(window)

      expect(subject.boundsOf(window)).toBeNull()
      expect(() => subject.destroy(window)).not.toThrow()
      expect(() => subject.close(window)).not.toThrow()
      expect(() => stop()).not.toThrow()
    },
  },
)
