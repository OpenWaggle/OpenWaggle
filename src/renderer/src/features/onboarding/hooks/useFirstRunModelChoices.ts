import { SupportedModelId } from '@shared/types/brand'
import { useEffect, useState } from 'react'
import { usePreferencesStore } from '@/features/settings'
import { createRendererLogger } from '@/shared/lib/logger'
import { modelsPageStartingModels } from '../lib/first-run-model'
import { useFirstRunStore } from '../state/first-run-store'
import type { useFirstRunModel } from './useFirstRunModel'

const logger = createRendererLogger('onboarding/first-run-models')

type FirstRunModel = ReturnType<typeof useFirstRunModel>

/** The window's enabled-model writes, one after another. */
let writes = Promise.resolve()

/**
 * Queues a write of the enabled models, computed from the settings the last write left, so quick
 * clicks never undo each other. Resolves whether it succeeded; a failure is logged.
 */
function updateEnabledModels(update: (current: readonly string[]) => string[]) {
  const write = writes
    .then(() => {
      const preferences = usePreferencesStore.getState()
      return preferences.setEnabledModels(update(preferences.settings.enabledModels))
    })
    .then(
      () => true,
      (error: unknown) => {
        logger.warn('Failed to change the enabled models', { error: String(error) })
        return false
      },
    )
  writes = write.then(() => undefined)
  return write
}

/**
 * The Models page's writes (docs/specs/first-run-onboarding.md): as it opens, the starting models
 * of every connected provider that has none and was not done before; then each checkbox and the
 * Default choice.
 */
export function useFirstRunModelChoices(setup: FirstRunModel) {
  const done = useFirstRunStore((state) => state.autoEnabledProviders)
  const recordAutoEnabled = useFirstRunStore((state) => state.recordAutoEnabled)
  const setSelectedModel = usePreferencesStore((state) => state.setSelectedModel)
  /** Providers this dialog already tried to start, so a write runs once at a time. */
  const [tried] = useState(() => new Set<string>())

  // The starting models are written once per provider; a failed write is tried again the next
  // time the dialog opens.
  const { settling, providers, enabledModels } = setup
  useEffect(() => {
    if (settling) return
    const starting = modelsPageStartingModels(providers, enabledModels, done)
    const fresh = starting.filter((entry) => !tried.has(entry.provider))
    if (fresh.length === 0) return
    for (const entry of fresh) tried.add(entry.provider)
    const added = fresh.flatMap((entry) => entry.modelIds)
    void updateEnabledModels((current) => [...new Set([...current, ...added])]).then((saved) => {
      if (saved) for (const entry of fresh) recordAutoEnabled(entry.provider)
    })
  }, [settling, providers, enabledModels, done, tried, recordAutoEnabled])

  function setModelEnabled(modelId: string, enabled: boolean) {
    void updateEnabledModels((current) =>
      enabled
        ? [...new Set([...current, modelId])]
        : current.filter((candidate) => candidate !== modelId),
    )
  }

  function chooseDefault(modelId: string) {
    setSelectedModel(SupportedModelId(modelId)).catch((error: unknown) => {
      logger.warn('Failed to save the default model', { error: String(error) })
    })
  }

  /** Saves the model the page shows as Default, so new Sessions start on what the person saw. */
  function keepShownDefault() {
    const shown = setup.defaultModel
    if (shown && shown.id !== setup.selectedModel) chooseDefault(shown.id)
  }

  return { setModelEnabled, chooseDefault, keepShownDefault }
}
