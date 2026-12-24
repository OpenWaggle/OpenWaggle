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
import * as Effect from 'effect/Effect'
import {
  existingInstallAppearance,
  readSavedAppearance,
  saveAppearance,
} from './app-appearance-file'
import { rendererWindows } from './app-windows'
import { windowAppearance } from './desktop-shell/window-appearance'
import { describeError } from './error-description'
import { createLogger } from './logger'
import type { Unsubscribe } from './ports/desktop-shell/shell-events'
import { onAuthoritativeSettingsChange } from './store/authoritative-settings'

const logger = createLogger('app-appearance')

/**
 * How long the first window waits for the saved Appearance. A slower disk opens it as if nothing
 * were saved (the operating system's colours), and the saved choice still applies when it arrives
 * before Settings do.
 */
const SAVED_APPEARANCE_WAIT_MS = 250

/** Each Appearance's main surface, `--color-bg` in `globals.css`. */
export const APP_WINDOW_BACKGROUND = { dark: '#141719', light: '#ffffff' } as const

let shown: AppearanceChoice | null = null
/** The choice the file holds, as far as this process knows. */
let saved: AppearanceChoice | null = null
/** The choice Settings asked for last. */
let wanted: AppearanceChoice | null = null
let writing = false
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

function showSavedOrInstallAppearance(userDataDirectory: string) {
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

/**
 * Before the first window opens: draws the choice the last start saved. With none saved, an install
 * from before the switch draws Dark, and a new one follows the operating system. Settles within
 * `waitMs` and never rejects: a missing colour must not hold or fail the window.
 */
export function showSavedAppearance(userDataDirectory: string, waitMs = SAVED_APPEARANCE_WAIT_MS) {
  const shownSaved = showSavedOrInstallAppearance(userDataDirectory).catch((error: unknown) => {
    logger.warn('The saved Appearance could not be shown', describeError(error))
  })
  return Promise.race([shownSaved, Effect.runPromise(Effect.sleep(waitMs))])
}

/**
 * Writes the wanted choice until the file holds it: a choice asked for during a write is written
 * after it. A failed write stops, and the next Settings try again.
 */
function writeWanted(userDataDirectory: string): Promise<void> {
  const choice = wanted
  if (choice === null || choice === saved) {
    writing = false
    return Promise.resolve()
  }
  return saveAppearance(userDataDirectory, choice).then((written) => {
    if (!written) {
      writing = false
      return undefined
    }
    saved = choice
    return writeWanted(userDataDirectory)
  })
}

function save(userDataDirectory: string, choice: AppearanceChoice) {
  wanted = choice
  if (writing) return
  writing = true
  // Started inside a promise, so a write that throws before it returns one still reaches the catch.
  saving = new Promise<void>((resolve) => {
    resolve(writeWanted(userDataDirectory))
  }).catch((error: unknown) => {
    writing = false
    logger.warn('The Appearance could not be saved', describeError(error))
  })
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

/** The saves under way, so a test leaves no file behind. */
export function appearanceSavesSettledForTests() {
  return saving
}
