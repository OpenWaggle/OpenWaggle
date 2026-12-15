/**
 * The app-wide Chat settings. `chatInstructions` (ADR 0076): text the agent of every Chat gets
 * after its opening, empty by default. `memoryInChats` (#622): whether Chats read and save
 * Personal notes; on by default, and saved off once for a profile that had Sessions when Memory
 * shipped (`withInitialMemorySetup`, decision 17). `memoryAskBeforeSaving` (#622 decision 2):
 * whether every note save waits for the user's approval, off by default. A present value of the
 * wrong type is refused by persisted-settings validation rather than read as the default.
 */
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import {
  SETTINGS_KEY_CHAT_INSTRUCTIONS,
  SETTINGS_KEY_MEMORY_ASK_BEFORE_SAVING,
  SETTINGS_KEY_MEMORY_IN_CHATS,
} from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

function resolveChatInstructions(raw: unknown) {
  return typeof raw === 'string' ? raw : DEFAULT_SETTINGS.chatInstructions
}

function resolveMemoryInChats(raw: unknown) {
  return typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS.memoryInChats
}

function resolveMemoryAskBeforeSaving(raw: unknown) {
  return typeof raw === 'boolean' ? raw : DEFAULT_SETTINGS.memoryAskBeforeSaving
}

export function resolveStoredChatInstructionsSettings(storedSettings: {
  readonly [SETTINGS_KEY_CHAT_INSTRUCTIONS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_IN_CHATS]?: unknown
  readonly [SETTINGS_KEY_MEMORY_ASK_BEFORE_SAVING]?: unknown
}) {
  return {
    chatInstructions: resolveChatInstructions(
      Object.hasOwn(storedSettings, SETTINGS_KEY_CHAT_INSTRUCTIONS)
        ? storedSettings[SETTINGS_KEY_CHAT_INSTRUCTIONS]
        : undefined,
    ),
    memoryInChats: resolveMemoryInChats(
      Object.hasOwn(storedSettings, SETTINGS_KEY_MEMORY_IN_CHATS)
        ? storedSettings[SETTINGS_KEY_MEMORY_IN_CHATS]
        : undefined,
    ),
    memoryAskBeforeSaving: resolveMemoryAskBeforeSaving(
      Object.hasOwn(storedSettings, SETTINGS_KEY_MEMORY_ASK_BEFORE_SAVING)
        ? storedSettings[SETTINGS_KEY_MEMORY_ASK_BEFORE_SAVING]
        : undefined,
    ),
  }
}

export function resolveNextChatInstructionsSettings(current: Settings, partial: Partial<Settings>) {
  return {
    chatInstructions:
      partial.chatInstructions === undefined
        ? current.chatInstructions
        : resolveChatInstructions(partial.chatInstructions),
    memoryInChats:
      partial.memoryInChats === undefined
        ? current.memoryInChats
        : resolveMemoryInChats(partial.memoryInChats),
    memoryAskBeforeSaving:
      partial.memoryAskBeforeSaving === undefined
        ? current.memoryAskBeforeSaving
        : resolveMemoryAskBeforeSaving(partial.memoryAskBeforeSaving),
  }
}

export function appendChatInstructionsSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.chatInstructions !== undefined,
    SETTINGS_KEY_CHAT_INSTRUCTIONS,
    next.chatInstructions,
  )
  appendChangedSetting(
    writes,
    partial.memoryInChats !== undefined,
    SETTINGS_KEY_MEMORY_IN_CHATS,
    next.memoryInChats,
  )
  appendChangedSetting(
    writes,
    partial.memoryAskBeforeSaving !== undefined,
    SETTINGS_KEY_MEMORY_ASK_BEFORE_SAVING,
    next.memoryAskBeforeSaving,
  )
}
