import { nativeTheme } from 'electron'
import type { WindowAppearanceShape } from '../../ports/desktop-shell/window-appearance'
import { electronWindowOf } from './electron-window-policy'

/** `nativeTheme.themeSource` is the app's whole Appearance: pages, menus, dialogs and title bars. */
export const electronWindowAppearance: WindowAppearanceShape = {
  setChoice: (choice) => {
    nativeTheme.themeSource = choice
  },
  drawsDark: () => nativeTheme.shouldUseDarkColors,
  onChanged: (listener) => {
    nativeTheme.on('updated', listener)
    return () => {
      nativeTheme.removeListener('updated', listener)
    }
  },
  setBackgroundColor: (window, color) => electronWindowOf(window)?.setBackgroundColor(color),
}
