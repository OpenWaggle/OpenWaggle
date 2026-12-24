import type { SessionId } from '@shared/types/brand'
import { Context } from 'effect'
import type { RendererSurface } from './renderer-surfaces'

/** One top-level app window and the page it shows. */
export interface DesktopWindow {
  readonly id: number
  readonly webContents: RendererSurface
  isDestroyed(): boolean
}

/** A window's place on the screen, or a display's work area, in screen points. */
export interface WindowBounds {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** An uncompressed BGRA bitmap, as the Windows taskbar overlay takes it. */
export interface DesktopBitmap {
  readonly pixels: Buffer
  readonly width: number
  readonly height: number
}

/** What `app-window-opening.ts` gives every app window as it opens. */
export interface AppWindowLook {
  /**
   * The colour the window shows where its page has not painted, the chosen Appearance's main
   * surface (ADR 0105), so a light window never opens or resizes dark.
   */
  readonly backgroundColor: string
}

export interface MainWindowRequest extends AppWindowLook {
  /** The window icon on Windows and Linux. */
  readonly appIconPath: string
  /** Records startup milestones (`window-ready-to-show`, `renderer-dom-ready`, ...). */
  readonly startupMark: (label: string) => void
  /**
   * Opens a link the page navigated to, or opened in a new window, outside the app's own
   * documents. The window never follows it; the app decides where it goes.
   */
  readonly openLink: (url: string) => void
  /**
   * Once ready, the window comes in front of every app as a focused window does
   * (`DesktopWindows.focus`): a reopen the user asked for, from the Session pop-out or a link.
   * Startup only shows it.
   */
  readonly comesForward?: boolean
}

/** A Session pop-out (`docs/specs/session-pop-out.md`): one Session's chat in its own window. */
export interface PopOutWindowRequest extends AppWindowLook {
  readonly sessionId: SessionId
  /** The branch and node the main window showed, so the pop-out opens where it was. */
  readonly branchId?: string
  readonly nodeId?: string
  /** The window icon on Windows and Linux. */
  readonly appIconPath: string
  /** As `MainWindowRequest.openLink`. */
  readonly openLink: (url: string) => void
  /** Where it opens (`session-pop-out-placement.ts`); the minimum size still applies. */
  readonly bounds: WindowBounds
}

/**
 * The app's top-level windows and the window policy (ADR 0064).
 *
 * Non-disruptive automation (`OPENWAGGLE_AUTOMATION=1`) never reveals or focuses a window: every
 * window is created hidden, and `reveal`, `revealInactive` and `focus` throw
 * `AutomationDesktopUiError` there instead of touching the screen.
 */
export interface DesktopWindowsShape {
  /**
   * Installs the window policy before anything else runs, in the app and in the Session Host:
   * under automation every OS-visible surface (windows, dialogs, external apps, menus,
   * notifications) fails closed. Keeping the app out of the Dock is
   * `SystemIntegrationShape.setActivationPolicy`.
   */
  readonly installWindowPolicy: () => void
  /**
   * After ready: the keyboard shortcuts of every window opened from now on. Unpackaged builds
   * toggle DevTools with F12; packaged builds swallow reload (Cmd/Ctrl+R) and the DevTools
   * chords; no build zooms with Cmd/Ctrl+Minus or Cmd/Ctrl+Shift+Equal.
   */
  readonly installWindowShortcuts: () => void
  /**
   * Opens the app's window on the renderer page, with the app's web security policy
   * (`WebSecurityShape`) applied, and shows it once it is ready (hidden under automation).
   */
  readonly openMainWindow: (request: MainWindowRequest) => DesktopWindow
  /**
   * Opens a Session pop-out on the app's page, with the same web security policy, kept above
   * other apps and on every desktop where the system allows it. Its page learns its role from
   * `window.api.getWindowRole()`. It shows and takes focus once ready (hidden under automation).
   */
  readonly openPopOutWindow: (request: PopOutWindowRequest) => DesktopWindow
  /** Closes a window at once: no hold is asked and no page can keep it open. */
  readonly destroy: (window: DesktopWindow) => void
  /**
   * Asks `onCloseRequested` each time something asks `window` to close: its close button, a
   * keyboard shortcut, `close`, or the app quitting. Answering `'hold'` keeps the window open
   * until `destroy`; `'close'` lets it close. `destroy` never asks. Once the system session ends
   * (Windows log off, restart or shut down, which quits with no `before-quit`) it no longer asks,
   * and every close goes through. Returns what stops asking.
   */
  readonly holdClose: (
    window: DesktopWindow,
    onCloseRequested: () => 'hold' | 'close',
  ) => () => void
  /** Where `window` is now; `null` once it is destroyed. */
  readonly boundsOf: (window: DesktopWindow) => WindowBounds | null
  /**
   * Where `window` rests in its normal state, the place worth remembering; `null` while it is
   * minimized, maximized or full screen, and once it is destroyed.
   */
  readonly restingBoundsOf: (window: DesktopWindow) => WindowBounds | null
  /** Calls `listener` each time the user moves or resizes `window`. Returns what stops it. */
  readonly onBoundsChanged: (window: DesktopWindow, listener: () => void) => () => void
  /**
   * The work area of each display, the primary display's first: the screen less the menu bar and
   * the Dock or taskbar.
   */
  readonly displayWorkAreas: () => readonly WindowBounds[]
  /**
   * The window that has keyboard focus, or `null` when the app is in the background. It can be a
   * window that shows no app page, such as a picture-in-picture viewer (`app-windows.ts`).
   */
  readonly focused: () => DesktopWindow | null
  /** The window that shows `surface`, or `null` for a page in no window. */
  readonly fromSurface: (surface: RendererSurface) => DesktopWindow | null
  readonly reveal: (window: DesktopWindow) => void
  /** Shows a window without taking focus from the app in front. */
  readonly revealInactive: (window: DesktopWindow) => void
  /** Restores a minimized window, shows it and gives it focus. */
  readonly focus: (window: DesktopWindow) => void
  /**
   * The Windows taskbar overlay icon of `window`; `null` removes it. Other platforms and
   * automation ignore it.
   */
  readonly setOverlayIcon: (
    window: DesktopWindow,
    bitmap: DesktopBitmap | null,
    description: string,
  ) => void
}

export class DesktopWindows extends Context.Service<DesktopWindows, DesktopWindowsShape>()(
  '@openwaggle/DesktopWindows',
) {}
