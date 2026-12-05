/**
 * The global `webSearch` Setting (ADR 0077): Settings > Web search, on by default. A present value
 * that does not decode is rejected by persisted-settings validation rather than read as the
 * default; unknown services inside a valid value are dropped. Keys are kept in the web search key
 * store, never here.
 */
import { Schema } from '@shared/schema'
import { webSearchSettingsSchema } from '@shared/schemas/web-search'
import type { Settings } from '@shared/types/settings'
import { resolveWebSearchSettings } from '@shared/types/web-search'
import { Option } from 'effect'
import { SETTINGS_KEY_WEB_SEARCH } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

const decodeStoredWebSearchSettings = Schema.decodeUnknownOption(webSearchSettingsSchema)

/**
 * The stored `webSearch` value, or the default when none is stored. Validation has already
 * rejected a stored value that does not decode, so only a caller that skips it gets the default
 * for one.
 */
export function resolveStoredWebSearchSettings(storedSettings: {
  readonly [SETTINGS_KEY_WEB_SEARCH]?: unknown
}) {
  const stored = Object.hasOwn(storedSettings, SETTINGS_KEY_WEB_SEARCH)
    ? storedSettings[SETTINGS_KEY_WEB_SEARCH]
    : undefined
  return {
    webSearch: resolveWebSearchSettings(
      Option.getOrUndefined(decodeStoredWebSearchSettings(stored)),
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
