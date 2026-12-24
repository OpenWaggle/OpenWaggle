import {
  FALLBACK_VOICE_LANGUAGE,
  isWhisperLanguageCode,
  WHISPER_LANGUAGES,
  type WhisperLanguageCode,
} from '@shared/voice-languages'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Select } from '@/shared/ui/Select'

const logger = createRendererLogger('settings/voice-language')

const VOICE_LANGUAGE_LABEL = 'Voice language'

/** Whisper's languages by name, so a person finds theirs alphabetically. */
const VOICE_LANGUAGE_OPTIONS = [...WHISPER_LANGUAGES].sort(([, a], [, b]) => a.localeCompare(b))

/** The operating system's language does not change while the app runs. */
const SYSTEM_VOICE_LANGUAGE_QUERY = {
  queryKey: ['system-voice-language'] as const,
  queryFn: () => api.getSystemVoiceLanguage(),
  staleTime: Number.POSITIVE_INFINITY,
}

/**
 * Settings > General > Voice language (#512). Until the person picks one, voice input uses the
 * operating system's language when Whisper supports it, otherwise English, and the list shows
 * that language.
 */
export function VoiceLanguageSetting() {
  const chosen = usePreferencesStore((state) => state.settings.voiceLanguage)
  const setVoiceLanguage = usePreferencesStore((state) => state.setVoiceLanguage)
  const systemLanguage = useQuery(SYSTEM_VOICE_LANGUAGE_QUERY)
  const [saving, setSaving] = useState(false)
  // English when the system's language cannot be read, rather than a list that never loads.
  const fallback = systemLanguage.isError ? FALLBACK_VOICE_LANGUAGE : undefined
  const language = chosen ?? systemLanguage.data ?? fallback

  const choose = (next: WhisperLanguageCode) => {
    if (saving || next === chosen) return
    setSaving(true)
    void setVoiceLanguage(next)
      .catch((error: unknown) => {
        logger.warn('Failed to update voice language', { error: String(error) })
      })
      .finally(() => setSaving(false))
  }

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold text-text-primary">Voice input</h3>
      <div className="flex min-h-14 items-center justify-between gap-4 rounded-lg border border-border bg-bg-card px-5 py-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <label htmlFor="voice-language" className="text-xs font-medium text-text-primary">
            {VOICE_LANGUAGE_LABEL}
          </label>
          <span className="text-xs text-text-tertiary">
            The language you dictate in. It starts as your system&apos;s language, or English when
            voice input does not support that one.
          </span>
        </div>
        <Select
          id="voice-language"
          aria-label={VOICE_LANGUAGE_LABEL}
          value={language ?? ''}
          disabled={saving || language === undefined}
          onChange={(event) => {
            const next = event.currentTarget.value
            if (isWhisperLanguageCode(next)) choose(next)
          }}
        >
          {language === undefined ? <option value="">Loading…</option> : null}
          {VOICE_LANGUAGE_OPTIONS.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </Select>
      </div>
    </div>
  )
}
