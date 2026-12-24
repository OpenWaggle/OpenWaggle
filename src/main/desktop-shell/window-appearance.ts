import { electronWindowAppearance } from '../adapters/electron/electron-window-appearance'
import type { WindowAppearanceShape } from '../ports/desktop-shell/window-appearance'

/** The desktop shell's WindowAppearance (ADR 0064), bound to its Electron adapter. */
export const windowAppearance: WindowAppearanceShape = electronWindowAppearance
