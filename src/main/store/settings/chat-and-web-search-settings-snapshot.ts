import type { Settings } from '@shared/types/settings'
import {
  resolveNextChatInstructionsSettings,
  resolveStoredChatInstructionsSettings,
} from './chat-instructions-settings'
import type { SETTINGS_KEY_CHAT_INSTRUCTIONS, SETTINGS_KEY_WEB_SEARCH } from './keys'
import { resolveNextWebSearchSettings, resolveStoredWebSearchSettings } from './web-search-settings'

/**
 * The Chat instructions (ADR 0076) and Settings > Web search (ADR 0077), resolved together to keep
 * the settings snapshot within its line budget.
 */
export function resolveStoredSettings(storedSettings: {
  readonly [SETTINGS_KEY_CHAT_INSTRUCTIONS]?: unknown
  readonly [SETTINGS_KEY_WEB_SEARCH]?: unknown
}) {
  return {
    ...resolveStoredChatInstructionsSettings(storedSettings),
    ...resolveStoredWebSearchSettings(storedSettings),
  }
}

export function resolveNextSettings(current: Settings, partial: Partial<Settings>) {
  return {
    ...resolveNextChatInstructionsSettings(current, partial),
    ...resolveNextWebSearchSettings(current, partial),
  }
}
