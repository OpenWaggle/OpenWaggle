/**
 * The Appearance the app's windows draw in (ADR 0105): Settings > Appearance's System, Light or
 * Dark, for every window, menu and dialog, and for each window's background, which shows before
 * its page paints and while it resizes.
 *
 * Settings come from the Session Host after the window opens, so the window first draws the choice
 * the last start saved (`app-appearance-file.ts`). With none saved, an install from before the
 * switch draws Dark and a new one follows the operating system, the same rule the settings store
 * and the renderer's start-up frame (`startup-interface-scale.ts`) apply.
 */
import type { AppearanceChoice } from '@shared/types/appearance-preferences'
import {
  existingInstallAppearance,
  readSavedAppearance,
  saveAppearance,
} from './app-appearance-file'
import { rendererWindows } from './app-windows'
import { windowAppearance } from './desktop-shell/window-appearance'
import type { Unsubscribe } from './ports/desktop-shell/shell-events'
import { onAuthoritativeSettingsChange } from './store/authoritative-settings'

/** Each Appearance's main surface, `--color-bg` in `globals.css`. */
export const APP_WINDOW_BACKGROUND = { dark: '#141719', light: '#ffffff' } as const

let shown: AppearanceChoice | null = null
let saved: AppearanceChoice | null = null
let saving = Promise.resolve()
let stopRepainting: Unsubscribe | null = null

/** The colour a window shows where its page has not painted, in the Appearance windows draw now. */
export function appWindowBackgroundColor() {
  return windowAppearance.drawsDark() ? APP_WINDOW_BACKGROUND.dark : APP_WINDOW_BACKGROUND.light
}

function repaintWindowBackgrounds() {
  const color = appWindowBackgroundColor()
  for (const window of rendererWindows()) windowAppearance.setBackgroundColor(window, color)
}

/** Draws every window, menu and dialog in `choice` from now on, open windows included. */
export function showAppearance(choice: AppearanceChoice) {
  // The operating system's changes reach an open window's background under System.
  stopRepainting ??= windowAppearance.onChanged(repaintWindowBackgrounds)
  if (shown === choice) return
  shown = choice
  windowAppearance.setChoice(choice)
  repaintWindowBackgrounds()
}

/**
 * Before the first window opens: draws the choice the last start saved. With none saved, an install
 * from before the switch draws Dark, and a new one follows the operating system.
 */
export function showSavedAppearance(userDataDirectory: string) {
  return readSavedAppearance(userDataDirectory)
    .then((savedChoice) =>
      (savedChoice === null
        ? existingInstallAppearance(userDataDirectory)
        : Promise.resolve(savedChoice)
      ).then((choice) => ({ savedChoice, choice })),
    )
    .then(({ savedChoice, choice }) => {
      // Settings that arrived during the reads are newer than either.
      if (shown !== null) return
      saved = savedChoice
      if (choice !== null) showAppearance(choice)
    })
}

function save(userDataDirectory: string, choice: AppearanceChoice) {
  if (saved === choice) return
  saved = choice
  saving = saving.then(() => saveAppearance(userDataDirectory, choice))
}

/**
 * Shows the choice in Settings each time this process's Settings change, and saves it for the
 * next start. Returns what stops it.
 */
export function followAppearanceSetting(userDataDirectory: string) {
  return onAuthoritativeSettingsChange((settings) => {
    if (!settings) return
    const choice = settings.appearancePreferences.appearance
    showAppearance(choice)
    save(userDataDirectory, choice)
  })
}

/**
 * Waits for the saves under way, then forgets what this process showed and saved, so each test
 * starts from a new process and leaves no file behind.
 */
export async function resetAppAppearanceForTests() {
  await saving
  stopRepainting?.()
  stopRepainting = null
  shown = null
  saved = null
  saving = Promise.resolve()
}
