/**
 * `memoryFirstSaveExplanation` (#622 decision 20): the one-time explanation of Memory sits inside
 * the first saved row the person sees. It records that row's tool call, so the explanation stays
 * with it and no other row shows one, and whether the person dismissed it.
 */
import type { MemoryFirstSaveExplanation } from '@shared/types/memory'
import { DEFAULT_SETTINGS, type Settings } from '@shared/types/settings'
import { SETTINGS_KEY_MEMORY_FIRST_SAVE_EXPLANATION } from './keys'
import { appendChangedSetting, type SettingsPatchWrite } from './settings-patch-writes'

function resolveFirstSaveExplanation(raw: unknown) {
  if (typeof raw !== 'object' || raw === null) return DEFAULT_SETTINGS.memoryFirstSaveExplanation
  const toolCallId = 'toolCallId' in raw ? raw.toolCallId : undefined
  const dismissed = 'dismissed' in raw ? raw.dismissed : undefined
  if (typeof toolCallId !== 'string' || typeof dismissed !== 'boolean') {
    return DEFAULT_SETTINGS.memoryFirstSaveExplanation
  }
  const explanation: MemoryFirstSaveExplanation = { toolCallId, dismissed }
  return explanation
}

export function resolveStoredMemoryFirstSaveSettings(storedSettings: {
  readonly [SETTINGS_KEY_MEMORY_FIRST_SAVE_EXPLANATION]?: unknown
}) {
  return {
    memoryFirstSaveExplanation: resolveFirstSaveExplanation(
      Object.hasOwn(storedSettings, SETTINGS_KEY_MEMORY_FIRST_SAVE_EXPLANATION)
        ? storedSettings[SETTINGS_KEY_MEMORY_FIRST_SAVE_EXPLANATION]
        : undefined,
    ),
  }
}

export function resolveNextMemoryFirstSaveSettings(current: Settings, partial: Partial<Settings>) {
  return {
    memoryFirstSaveExplanation:
      partial.memoryFirstSaveExplanation === undefined
        ? current.memoryFirstSaveExplanation
        : resolveFirstSaveExplanation(partial.memoryFirstSaveExplanation),
  }
}

export function appendMemoryFirstSaveSettingsWrites(
  writes: SettingsPatchWrite[],
  partial: Partial<Settings>,
  next: Settings,
) {
  appendChangedSetting(
    writes,
    partial.memoryFirstSaveExplanation !== undefined,
    SETTINGS_KEY_MEMORY_FIRST_SAVE_EXPLANATION,
    next.memoryFirstSaveExplanation,
  )
}
