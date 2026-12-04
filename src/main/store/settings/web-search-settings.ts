/**
 * The global `webSearch` Setting (ADR 0076): Settings > Web search, on by default. A present value
 * that does not decode is rejected by persisted-settings validation rather than read as the
 * default; unknown services inside a valid value are dropped. Keys are kept in the web search key
 * store, never here.
 */
import type { Settings } from '@shared/types/settings'
import { resolveWebSearchSettings } from '@shared/types/web-search'
import { SETTINGS_KEY_WEB_SEARCH } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

export function resolveStoredWebSearchSettings(storedSettings: Readonly<Record<string, unknown>>) {
  return {
    webSearch: resolveWebSearchSettings(
      Object.hasOwn(storedSettings, SETTINGS_KEY_WEB_SEARCH)
        ? storedSettings[SETTINGS_KEY_WEB_SEARCH]
        : undefined,
    ),
  }
}

export function resolveNextWebSearchSettings(current: Settings, partial: Partial<Settings>) {
  return {
    webSearch:
      partial.webSearch === undefined
        ? current.webSearch
        : resolveWebSearchSettings(partial.webSearch),
  }
}

export function appendWebSearchSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.webSearch !== undefined,
    SETTINGS_KEY_WEB_SEARCH,
    next.webSearch,
  )
}
