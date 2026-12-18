import type { Settings } from '@shared/types/settings'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'

/** The Memory settings the conversation itself changes (#622 decision 20). */
type ConversationMemorySettings = Partial<
  Pick<Settings, 'memoryInChats' | 'memoryFirstSaveExplanation'>
>

/**
 * Saves Memory settings changed from a row in the conversation, and keeps this window's copy in
 * step so a later save keeps them; other windows hear of it from the desktop app.
 */
export async function persistConversationMemorySettings(patch: ConversationMemorySettings) {
  const result = await api.updateSettings(patch)
  if (!result.ok) throw new Error(result.error)
  usePreferencesStore.setState((state) => ({ settings: { ...state.settings, ...patch } }))
}
