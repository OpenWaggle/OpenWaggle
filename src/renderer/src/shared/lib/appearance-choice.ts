import type { AppearanceChoice } from '@shared/types/appearance-preferences'
import { appearanceForChoice, DARK_COLOR_SCHEME_QUERY } from './appearance'

const THEME_ATTRIBUTE = 'data-theme'

let chosen: AppearanceChoice | null = null
let colorScheme: MediaQueryList | null = null

/** The window's color scheme query, listened to from its first read; null without `matchMedia`. */
function colorSchemeQuery() {
  if (colorScheme !== null) return colorScheme
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null
  colorScheme = window.matchMedia(DARK_COLOR_SCHEME_QUERY)
  colorScheme.addEventListener('change', showChosenAppearance)
  return colorScheme
}

function showChosenAppearance() {
  if (chosen === null) return
  // A page with no media queries (jsdom) has no system to follow: System draws the app's Dark.
  const systemIsDark = colorSchemeQuery()?.matches ?? true
  document.documentElement.setAttribute(THEME_ATTRIBUTE, appearanceForChoice(chosen, systemIsDark))
}

/**
 * Draws the window in `choice` (ADR 0105). Under System it changes with the operating system,
 * with no reload; the main process changes the query when the choice changes in another window.
 */
export function applyAppearanceChoice(choice: AppearanceChoice) {
  chosen = choice
  showChosenAppearance()
}
