/**
 * `voiceLanguage` (#512): the Whisper language voice input transcribes as. It stays `null` until
 * the person picks one in Settings; voice input then follows the operating system's language,
 * which only the desktop shell knows, so the store keeps no default of its own.
 */
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { isWhisperLanguageCode } from '@shared/voice-languages'
import { SETTINGS_KEY_VOICE_LANGUAGE } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

function resolveVoiceLanguage(raw: unknown) {
  return typeof raw === 'string' && isWhisperLanguageCode(raw)
    ? raw
    : DEFAULT_SETTINGS.voiceLanguage
}

export function resolveStoredVoiceLanguageSettings(storedSettings: {
  readonly [SETTINGS_KEY_VOICE_LANGUAGE]?: unknown
}) {
  return {
    voiceLanguage: resolveVoiceLanguage(
      Object.hasOwn(storedSettings, SETTINGS_KEY_VOICE_LANGUAGE)
        ? storedSettings[SETTINGS_KEY_VOICE_LANGUAGE]
        : undefined,
    ),
  }
}

export function resolveNextVoiceLanguageSettings(current: Settings, partial: Partial<Settings>) {
  return {
    voiceLanguage:
      partial.voiceLanguage === undefined
        ? current.voiceLanguage
        : resolveVoiceLanguage(partial.voiceLanguage),
  }
}

export function appendVoiceLanguageSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.voiceLanguage !== undefined,
    SETTINGS_KEY_VOICE_LANGUAGE,
    next.voiceLanguage,
  )
}
