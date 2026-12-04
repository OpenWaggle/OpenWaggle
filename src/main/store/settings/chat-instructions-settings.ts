/**
 * The global `chatInstructions` Setting (ADR 0075): text the agent of every Chat gets after its
 * opening, empty by default. A present value that is not text is refused by persisted-settings
 * validation rather than read as empty.
 */
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { SETTINGS_KEY_CHAT_INSTRUCTIONS } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

function resolveChatInstructions(raw: unknown) {
  return typeof raw === 'string' ? raw : DEFAULT_SETTINGS.chatInstructions
}

export function resolveStoredChatInstructionsSettings(storedSettings: {
  readonly [SETTINGS_KEY_CHAT_INSTRUCTIONS]?: unknown
}) {
  return {
    chatInstructions: resolveChatInstructions(
      Object.hasOwn(storedSettings, SETTINGS_KEY_CHAT_INSTRUCTIONS)
        ? storedSettings[SETTINGS_KEY_CHAT_INSTRUCTIONS]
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
}
