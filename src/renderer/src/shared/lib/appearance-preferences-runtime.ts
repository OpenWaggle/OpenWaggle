import { PERCENT_BASE } from '@shared/constants/math'
import { parseJsonUnknown, safeDecodeUnknown } from '@shared/schema'
import { appearancePreferencesSchema } from '@shared/schemas/appearance-preferences'
import {
  type AppearancePreferences,
  DEFAULT_APPEARANCE_PREFERENCES,
  LEGACY_APPEARANCE_CHOICE,
  TERMINAL_PALETTE_ROLES,
  type TerminalPaletteRole,
} from '@shared/types/appearance-preferences'
import { create } from 'zustand'
import { applyAppearanceChoice } from './appearance-choice'
import { APPEARANCE_PREFERENCES_CACHE_KEY } from './appearance-preferences-cache-key'

interface AppearancePreferencesRuntimeState {
  readonly preferences: AppearancePreferences
}

const TERMINAL_OVERRIDE_PROPERTY: Readonly<Record<TerminalPaletteRole, string>> = {
  background: '--terminal-background-override',
  foreground: '--terminal-foreground-override',
  cursor: '--terminal-cursor-override',
  selection: '--terminal-selection-override',
  scrollbar: '--terminal-scrollbar-override',
}

export const useAppearancePreferencesRuntimeStore = create<AppearancePreferencesRuntimeState>(
  () => ({ preferences: DEFAULT_APPEARANCE_PREFERENCES }),
)

function setPreferenceOverride(
  root: HTMLElement,
  property: string,
  value: string | number | boolean,
  defaultValue: string | number | boolean,
  serialize: (input: typeof value) => string = String,
) {
  if (value === defaultValue) {
    root.style.removeProperty(property)
    return
  }
  root.style.setProperty(property, serialize(value))
}

function applyAppearancePreferences(preferences: AppearancePreferences) {
  if (typeof document === 'undefined') return
  applyAppearanceChoice(preferences.appearance)
  const root = document.documentElement
  const typography = preferences.typography
  const terminalFontFamily = typography.terminalUsesCodeFont
    ? typography.codeFontFamily
    : typography.terminalFontFamily

  const defaults = DEFAULT_APPEARANCE_PREFERENCES.typography
  setPreferenceOverride(
    root,
    '--font-sans',
    typography.interfaceFontFamily,
    defaults.interfaceFontFamily,
  )
  setPreferenceOverride(
    root,
    '--font-document',
    typography.documentFontFamily,
    defaults.documentFontFamily,
  )
  setPreferenceOverride(root, '--font-mono', typography.codeFontFamily, defaults.codeFontFamily)
  const terminalUsesAppearanceDefault =
    typography.terminalUsesCodeFont === defaults.terminalUsesCodeFont &&
    typography.codeFontFamily === defaults.codeFontFamily
  if (terminalUsesAppearanceDefault) root.style.removeProperty('--font-terminal')
  else root.style.setProperty('--font-terminal', terminalFontFamily)
  setPreferenceOverride(
    root,
    '--font-document-size',
    typography.documentFontSize,
    defaults.documentFontSize,
    (value) => `${value}px`,
  )
  setPreferenceOverride(
    root,
    '--font-document-line-height',
    typography.documentLineHeight,
    defaults.documentLineHeight,
    (value) => String(Number(value) / PERCENT_BASE),
  )
  setPreferenceOverride(
    root,
    '--font-code-size',
    typography.codeFontSize,
    defaults.codeFontSize,
    (value) => `${value}px`,
  )
  setPreferenceOverride(
    root,
    '--font-code-line-height',
    typography.codeLineHeight,
    defaults.codeLineHeight,
    (value) => `${value}px`,
  )
  setPreferenceOverride(
    root,
    '--font-terminal-size',
    typography.terminalFontSize,
    defaults.terminalFontSize,
    (value) => `${value}px`,
  )
  setPreferenceOverride(
    root,
    '--font-code-ligatures',
    typography.codeLigatures,
    defaults.codeLigatures,
    (value) => (value ? 'normal' : 'none'),
  )
  root.style.fontSize =
    typography.interfaceScale === defaults.interfaceScale ? '' : `${typography.interfaceScale}%`

  for (const role of TERMINAL_PALETTE_ROLES) {
    const value = preferences.terminalPalette[role]
    const property = TERMINAL_OVERRIDE_PROPERTY[role]
    if (value === null) root.style.removeProperty(property)
    else root.style.setProperty(property, value)
  }

  if (preferences.motion === 'reduced') {
    root.setAttribute('data-motion', 'reduced')
  } else {
    root.removeAttribute('data-motion')
  }
}

/** The last appearance applied, under APPEARANCE_PREFERENCES_CACHE_KEY: a cache only, Settings always replace it. */
function appearanceCacheStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function cacheAppearancePreferences(preferences: AppearancePreferences) {
  try {
    appearanceCacheStorage()?.setItem(APPEARANCE_PREFERENCES_CACHE_KEY, JSON.stringify(preferences))
  } catch {
    // A full or unavailable storage only costs the next launch its cached appearance.
  }
}

/** Applies the cached appearance, if there is a valid one; a damaged cache is dropped. */
export function restoreCachedAppearancePreferences() {
  const storage = appearanceCacheStorage()
  let raw: string | null
  try {
    raw = storage?.getItem(APPEARANCE_PREFERENCES_CACHE_KEY) ?? null
  } catch {
    return false
  }
  if (raw === null) return false
  const preferences = decodeCachedAppearancePreferences(raw)
  if (!preferences) {
    storage?.removeItem(APPEARANCE_PREFERENCES_CACHE_KEY)
    return false
  }
  useAppearancePreferencesRuntimeStore.setState({ preferences })
  applyAppearancePreferences(preferences)
  return true
}

/** A cache written before the System, Light and Dark choice belongs to an install that stays Dark (ADR 0105). */
function withLegacyChoice(cached: unknown) {
  if (typeof cached !== 'object' || cached === null || 'appearance' in cached) return cached
  return { ...cached, appearance: LEGACY_APPEARANCE_CHOICE }
}

function decodeCachedAppearancePreferences(raw: string) {
  try {
    const decoded = safeDecodeUnknown(
      appearancePreferencesSchema,
      withLegacyChoice(parseJsonUnknown(raw)),
    )
    return decoded.success ? decoded.data : null
  } catch {
    return null
  }
}

export function setRuntimeAppearancePreferences(preferences: AppearancePreferences) {
  useAppearancePreferencesRuntimeStore.setState({ preferences })
  applyAppearancePreferences(preferences)
  cacheAppearancePreferences(preferences)
}

/** The browser's root font size, before the interface scale. */
const DEFAULT_ROOT_FONT_PX = 16

/*
 * The scale is read here, beside where it is applied: this module is a chunk of its own that both
 * windows already load, so its readers cost no extra request (`docs/specs/session-pop-out.md`,
 * "Performance").
 */

/** The root element's font size in px, which the interface scale sets. */
export function rootFontPx() {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(size) && size > 0 ? size : DEFAULT_ROOT_FONT_PX
}

/**
 * How much bigger than at 100% the interface draws what is sized in `rem`: 1.25 at 125%. A width
 * written in px for the 100% layout is that many times wider on screen.
 */
export function interfaceScaleFactor() {
  return rootFontPx() / DEFAULT_ROOT_FONT_PX
}

/** Calls `callback` when the interface scale changes, which sets the root element's font size. */
export function observeInterfaceScale(callback: () => void) {
  if (typeof MutationObserver === 'undefined') return () => {}
  const observer = new MutationObserver(callback)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  return () => observer.disconnect()
}
