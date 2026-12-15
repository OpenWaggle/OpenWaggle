import type { Settings } from '@shared/types/settings'
import { usePreferencesStore } from '@/features/settings/state'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('onboarding/memory-setup')

/** The two switches the dialog offers, both on until the person turns one off. */
export interface MemorySetupChoice {
  readonly notesInChats: boolean
  readonly personalNotesInProjects: boolean
}

/**
 * Answers the dialog that offers Memory after the update (#622 decision 17). Turn on saves the
 * switches as chosen; Not now, Escape or a click outside (`null`) saves nothing but the answer, so
 * notes stay off. Either way the dialog never shows again. The window closes it at once; a save
 * that fails is logged, and the Host still says `pending`, so the next launch asks again.
 */
export async function answerMemorySetup(choice: MemorySetupChoice | null) {
  const patch: Partial<Settings> = {
    ...(choice
      ? {
          memoryInChats: choice.notesInChats,
          memoryPersonalNotesInProjects: choice.personalNotesInProjects,
        }
      : {}),
    memoryExistingUserSetup: 'answered',
  }
  usePreferencesStore.setState((state) => ({ settings: { ...state.settings, ...patch } }))
  try {
    const result = await api.updateSettings(patch)
    if (!result.ok) throw new Error(result.error)
  } catch (error) {
    logger.warn('Could not save the answer to the Memory dialog', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
