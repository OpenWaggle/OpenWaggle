import type { Settings } from '@shared/types/settings'
import {
  resolveNextChatInstructionsSettings,
  resolveStoredChatInstructionsSettings,
} from './chat-instructions-settings'
import {
  resolveNextFavoriteProjectsSettings,
  resolveStoredFavoriteProjectsSettings,
} from './favorite-projects-settings'
import {
  resolveNextGithubStarPromptSettings,
  resolveStoredGithubStarPromptSettings,
} from './github-star-prompt-settings'
import {
  resolveNextProjectIconSettings,
  resolveStoredProjectIconSettings,
} from './project-icon-settings'
import type {
  SETTINGS_KEY_CHAT_INSTRUCTIONS,
  SETTINGS_KEY_FAVORITE_PROJECTS,
  SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED,
  SETTINGS_KEY_MEMORY_ALWAYS_LOADED_LIMIT,
  SETTINGS_KEY_MEMORY_ASK_BEFORE_SAVING,
  SETTINGS_KEY_RESUME_AT_USAGE_LIMIT_RESET,
  SETTINGS_KEY_MEMORY_BY_PROJECT,
  SETTINGS_KEY_MEMORY_COMB_FOLDERS,
  SETTINGS_KEY_MEMORY_EXISTING_USER_SETUP,
  SETTINGS_KEY_MEMORY_FIRST_SAVE_EXPLANATION,
  SETTINGS_KEY_MEMORY_IN_CHATS,
  SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS,
  SETTINGS_KEY_MEMORY_PROVIDER_PINS,
  SETTINGS_KEY_EXTENSION_OPEN_URL_SCHEMES_ALLOWED,
  SETTINGS_KEY_MEMORY_PROVIDERS_ENABLED,
  SETTINGS_KEY_MEMORY_SAVE_DESTINATION,
  SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS,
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
import {
  resolveNextMemoryProviderSettings,
  resolveStoredMemoryProviderSettings,
} from './memory-provider-settings'
import { resolveNextMemorySettings, resolveStoredMemorySettings } from './memory-settings'
import {
  resolveNextVoiceLanguageSettings,
  resolveStoredVoiceLanguageSettings,
} from './voice-language-settings'
import { resolveNextWebSearchSettings, resolveStoredWebSearchSettings } from './web-search-settings'

/**
 * The Chat instructions (ADR 0076), the Memory page (#622), Settings > Web search (ADR 0077) and
 * the Voice language (#512), the Favorite projects and the Project icon avatar switch, resolved together to keep the settings snapshot within its line budget.
 */
export function resolveStoredSettings(storedSettings: {
  readonly [SETTINGS_KEY_CHAT_INSTRUCTIONS]?: unknown
  readonly [SETTINGS_KEY_FAVORITE_PROJECTS]?: unknown
  readonly [SETTINGS_KEY_GITHUB_STAR_PROMPT_DISMISSED]?: unknown
  readonly [SETTINGS_KEY_USE_GIT_HOST_PROJECT_AVATARS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_IN_CHATS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_COMB_FOLDERS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_PERSONAL_NOTES_IN_PROJECTS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_ALWAYS_LOADED_LIMIT]?: unknown
  readonly [SETTINGS_KEY_MEMORY_BY_PROJECT]?: unknown
  readonly [SETTINGS_KEY_MEMORY_ASK_BEFORE_SAVING]?: unknown
  readonly [SETTINGS_KEY_RESUME_AT_USAGE_LIMIT_RESET]?: unknown
  readonly [SETTINGS_KEY_MEMORY_FIRST_SAVE_EXPLANATION]?: unknown
  readonly [SETTINGS_KEY_MEMORY_EXISTING_USER_SETUP]?: unknown
  readonly [SETTINGS_KEY_MEMORY_PROVIDERS_ENABLED]?: unknown
  readonly [SETTINGS_KEY_MEMORY_SAVE_DESTINATION]?: unknown
  readonly [SETTINGS_KEY_MEMORY_PROVIDER_PINS]?: unknown
  readonly [SETTINGS_KEY_EXTENSION_OPEN_URL_SCHEMES_ALLOWED]?: unknown
  readonly [SETTINGS_KEY_WEB_SEARCH]?: unknown
  readonly [SETTINGS_KEY_VOICE_LANGUAGE]?: unknown
}) {
  return {
    ...resolveStoredChatInstructionsSettings(storedSettings),
    ...resolveStoredGithubStarPromptSettings(storedSettings),
    ...resolveStoredFavoriteProjectsSettings(storedSettings),
    ...resolveStoredProjectIconSettings(storedSettings),
    ...resolveStoredMemoryCombFolderSettings(storedSettings),
    ...resolveStoredMemorySettings(storedSettings),
    ...resolveStoredMemoryFirstSaveSettings(storedSettings),
    ...resolveStoredMemoryProviderSettings(storedSettings),
    ...resolveStoredWebSearchSettings(storedSettings),
    ...resolveStoredVoiceLanguageSettings(storedSettings),
  }
}

export function resolveNextSettings(current: Settings, partial: Partial<Settings>) {
  return {
    ...resolveNextChatInstructionsSettings(current, partial),
    ...resolveNextGithubStarPromptSettings(current, partial),
    ...resolveNextFavoriteProjectsSettings(current, partial),
    ...resolveNextProjectIconSettings(current, partial),
    ...resolveNextMemoryCombFolderSettings(current, partial),
    ...resolveNextMemorySettings(current, partial),
    ...resolveNextMemoryFirstSaveSettings(current, partial),
    ...resolveNextMemoryProviderSettings(current, partial),
    ...resolveNextWebSearchSettings(current, partial),
    ...resolveNextVoiceLanguageSettings(current, partial),
  }
}
