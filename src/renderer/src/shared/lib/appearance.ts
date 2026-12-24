import type { AppearanceChoice } from '@shared/types/appearance-preferences'

export type OpenWaggleStandardAppearanceName =
  | 'dark'
  | 'light'
  | 'high-contrast-dark'
  | 'high-contrast-light'
/** `debug` is a development Appearance that proves every role re-renders (ADR 0024). */
export type OpenWaggleAppearanceName = OpenWaggleStandardAppearanceName | 'debug'

export function isOpenWaggleStandardAppearanceName(
  value: string | null,
): value is OpenWaggleStandardAppearanceName {
  return (
    value === 'dark' ||
    value === 'light' ||
    value === 'high-contrast-dark' ||
    value === 'high-contrast-light'
  )
}

/**
 * Matches while the window should draw dark. Under System it follows the operating system; under
 * Light or Dark the main process holds it to the choice (`nativeTheme.themeSource`, ADR 0105).
 */
export const DARK_COLOR_SCHEME_QUERY = '(prefers-color-scheme: dark)'

/** The Appearance a choice shows: Light and Dark their own, System the operating system's. */
export function appearanceForChoice(choice: AppearanceChoice, systemIsDark: boolean) {
  if (choice !== 'system') return choice
  return systemIsDark ? ('dark' as const) : ('light' as const)
}
