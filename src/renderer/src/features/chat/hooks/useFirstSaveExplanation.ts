import { useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { usePreferencesStore } from '@/features/settings/state'
import { createRendererLogger } from '@/shared/lib/logger'
import { useUIStore } from '@/shell/ui-store'
import { CONVERSATION_MEMORY } from '../constants/memory'
import { persistConversationMemorySettings } from '../lib/memory-settings-writes'

const logger = createRendererLogger('memory')

/** The row claiming the explanation while its save is on the way, so no second row claims it. */
let claimingToolCallId: string | null = null

function logFailure(action: string) {
  return (error: unknown) =>
    logger.warn(`Could not ${action}`, {
      error: error instanceof Error ? error.message : String(error),
    })
}

function claim(toolCallId: string) {
  claimingToolCallId = toolCallId
  void persistConversationMemorySettings({
    memoryFirstSaveExplanation: { toolCallId, dismissed: false },
  }).catch((error: unknown) => {
    claimingToolCallId = null
    logFailure('keep the first save explanation')(error)
  })
}

function dismiss(toolCallId: string, extra: { readonly turnOff?: true } = {}) {
  return persistConversationMemorySettings({
    memoryFirstSaveExplanation: { toolCallId, dismissed: true },
    ...(extra.turnOff ? { memoryInChats: false } : {}),
  })
}

/**
 * The one-time explanation of Memory inside the first saved row the person sees (#622 decision
 * 20). The first eligible row to show claims it in Settings, so it stays with that row after a
 * reload and no other row shows one; Got it, See my notes and Turn off Memory dismiss it.
 */
export function useFirstSaveExplanation(toolCallId: string, eligible: boolean) {
  const explanation = usePreferencesStore((state) => state.settings.memoryFirstSaveExplanation)
  const settingsLoaded = usePreferencesStore((state) => state.isLoaded)
  const navigate = useNavigate()
  const unclaimed = eligible && settingsLoaded && explanation === null

  useEffect(() => {
    if (unclaimed && claimingToolCallId === null) claim(toolCallId)
  }, [unclaimed, toolCallId])

  return {
    shown: explanation?.toolCallId === toolCallId && !explanation.dismissed,
    gotIt: () => void dismiss(toolCallId).catch(logFailure('dismiss the first save explanation')),
    seeNotes: () => {
      void dismiss(toolCallId).catch(logFailure('dismiss the first save explanation'))
      void navigate({ to: '/settings/$tab', params: { tab: CONVERSATION_MEMORY.SETTINGS_TAB } })
    },
    turnOff: () =>
      void dismiss(toolCallId, { turnOff: true })
        .then(() =>
          useUIStore.getState().showToast('Memory is off. Turn it on again in Settings > Memory.'),
        )
        .catch((error: unknown) => {
          logFailure('turn off Memory')(error)
          useUIStore.getState().showToast('Could not turn off Memory.', 'error')
        }),
  }
}
