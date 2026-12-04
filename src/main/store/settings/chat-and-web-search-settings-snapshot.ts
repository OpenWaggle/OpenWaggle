import type { Settings } from '@shared/types/settings'
import {
  resolveNextChatInstructionsSettings,
  resolveStoredChatInstructionsSettings,
} from './chat-instructions-settings'
import { resolveNextWebSearchSettings, resolveStoredWebSearchSettings } from './web-search-settings'

/**
 * The Chat instructions (ADR 0075) and Settings > Web search (ADR 0076), resolved together to keep
 * the settings snapshot within its line budget.
 */
export function resolveStoredSettings(storedSettings: Readonly<Record<string, unknown>>) {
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
