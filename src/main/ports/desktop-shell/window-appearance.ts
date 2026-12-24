import type { AppearanceChoice } from '@shared/types/appearance-preferences'
import { Context } from 'effect'
import type { DesktopWindow } from './desktop-windows'
import type { Unsubscribe } from './shell-events'

/**
 * Which Appearance the app's windows draw in (ADR 0105): their pages' `prefers-color-scheme`, the
 * system's own controls (scrollbars, context menus, dialogs, a Windows or Linux title bar), and
 * the colour a window shows where its page has not painted yet.
 */
export interface WindowAppearanceShape {
  /**
   * Draws every window, menu and dialog in `choice`. System follows the operating system, also
   * when it changes later; Light and Dark hold whatever the operating system does.
   */
  readonly setChoice: (choice: AppearanceChoice) => void
  /** Whether windows draw dark now: Dark, or System while the operating system is dark. */
  readonly drawsDark: () => boolean
  /** Calls `listener` each time `drawsDark` may have changed. */
  readonly onChanged: (listener: () => void) => Unsubscribe
  /** The colour `window` shows where its page has not painted: as it opens, and as it resizes. */
  readonly setBackgroundColor: (window: DesktopWindow, color: string) => void
}

export class WindowAppearance extends Context.Service<WindowAppearance, WindowAppearanceShape>()(
  '@openwaggle/WindowAppearance',
) {}
