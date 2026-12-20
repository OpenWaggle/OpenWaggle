import type { Settings } from '@shared/types/settings'
import {
  resolveNextChatInstructionsSettings,
  resolveStoredChatInstructionsSettings,
} from './chat-instructions-settings'
import type {
  SETTINGS_KEY_CHAT_INSTRUCTIONS,
  SETTINGS_KEY_MEMORY_ALWAYS_LOADED_LIMIT,
  SETTINGS_KEY_MEMORY_ASK_BEFORE_SAVING,
  SETTINGS_KEY_MEMORY_BY_PROJECT,
  SETTINGS_KEY_MEMORY_COMB_FOLDERS,
  SETTINGS_KEY_MEMORY_EXISTING_USER_SETUP,
  SETTINGS_KEY_MEMORY_FIRST_SAVE_EXPLANATION,
  SETTINGS_KEY_MEMORY_IN_CHATS,
  SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS,
  SETTINGS_KEY_MEMORY_PROVIDER,
  SETTINGS_KEY_MEMORY_VAULT,
  SETTINGS_KEY_VOICE_LANGUAGE,
  SETTINGS_KEY_WEB_SEARCH,
} from './keys'
import {
  resolveNextMemoryCombFolderSettings,
  resolveStoredMemoryCombFolderSettings,
} from './memory-comb-folder-settings'
import {
  resolveNextMemoryFirstSaveSettings,
  resolveStoredMemoryFirstSaveSettings,
} from './memory-first-save-settings'
import { resolveNextMemorySettings, resolveStoredMemorySettings } from './memory-settings'
import {
  resolveNextMemoryVaultSettings,
  resolveStoredMemoryVaultSettings,
} from './memory-vault-settings'
import {
  resolveNextVoiceLanguageSettings,
  resolveStoredVoiceLanguageSettings,
} from './voice-language-settings'
import { resolveNextWebSearchSettings, resolveStoredWebSearchSettings } from './web-search-settings'

/**
 * The Chat instructions (ADR 0076), Settings > Memory (#622), Settings > Web search (ADR 0077) and
 * the Voice language (#512), resolved together to keep the settings snapshot within its line budget.
 */
export function resolveStoredSettings(storedSettings: {
  readonly [SETTINGS_KEY_CHAT_INSTRUCTIONS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_IN_CHATS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_COMB_FOLDERS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_PROVIDER]?: unknown
  readonly [SETTINGS_KEY_MEMORY_VAULT]?: unknown
  readonly [SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_ALWAYS_LOADED_LIMIT]?: unknown
  readonly [SETTINGS_KEY_MEMORY_BY_PROJECT]?: unknown
  readonly [SETTINGS_KEY_MEMORY_ASK_BEFORE_SAVING]?: unknown
  readonly [SETTINGS_KEY_MEMORY_FIRST_SAVE_EXPLANATION]?: unknown
  readonly [SETTINGS_KEY_MEMORY_EXISTING_USER_SETUP]?: unknown
  readonly [SETTINGS_KEY_WEB_SEARCH]?: unknown
  readonly [SETTINGS_KEY_VOICE_LANGUAGE]?: unknown
}) {
  return {
    ...resolveStoredChatInstructionsSettings(storedSettings),
    ...resolveStoredMemoryCombFolderSettings(storedSettings),
    ...resolveStoredMemoryVaultSettings(storedSettings),
    ...resolveStoredMemorySettings(storedSettings),
    ...resolveStoredMemoryFirstSaveSettings(storedSettings),
    ...resolveStoredWebSearchSettings(storedSettings),
    ...resolveStoredVoiceLanguageSettings(storedSettings),
  }
}

export function resolveNextSettings(current: Settings, partial: Partial<Settings>) {
  return {
    ...resolveNextChatInstructionsSettings(current, partial),
    ...resolveNextMemoryCombFolderSettings(current, partial),
    ...resolveNextMemoryVaultSettings(current, partial),
    ...resolveNextMemorySettings(current, partial),
    ...resolveNextMemoryFirstSaveSettings(current, partial),
    ...resolveNextWebSearchSettings(current, partial),
    ...resolveNextVoiceLanguageSettings(current, partial),
  }
}
