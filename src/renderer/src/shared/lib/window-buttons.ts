import { usesAppleShortcuts } from './shortcut-display'

/**
 * Whether the window's own buttons are drawn over the top left of the page. That is macOS, whose
 * window has no title bar of its own (`titleBarStyle: 'hiddenInset'`, `electron-main-window.ts`),
 * outside fullscreen, where the buttons hide. Whatever starts at the top left then starts 80px in
 * (`pl-20`). On Windows and Linux the window draws its own title bar, so nothing gives way.
 */
export function windowButtonsInset(isFullscreen: boolean) {
  return usesAppleShortcuts() && !isFullscreen
}
