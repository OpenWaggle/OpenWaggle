import { useEffect, useRef } from 'react'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings'
import { createRendererLogger } from '@/shared/lib/logger'
import {
  connectedProviders,
  hasRunnableEnabledModel,
  preferredConnectedProvider,
  recommendedModel,
} from '../lib/first-run-model'
import { useFirstRunStore } from '../state/first-run-store'

const logger = createRendererLogger('onboarding/first-run')

/** The first enabled model that can run now: the one a new Session starts on with no default. */
function runnableEnabledModel(
  providers: ReturnType<typeof useProviderStore.getState>['providerModels'],
  enabledModels: readonly string[],
) {
  for (const modelId of enabledModels) {
    for (const provider of providers) {
      const model = provider.models.find(
        (candidate) => candidate.id === modelId && candidate.available,
      )
      if (model) return { ...model, providerName: provider.displayName }
    }
  }
  return null
}

/**
 * Where the person is in the first-run checklist while it shows (docs/specs/first-run-checklist.md;
 * `useFirstRunVisible` decides that). A connected provider with no runnable enabled model gets its
 * recommended model enabled, once per provider.
 */
export function useFirstRunChecklist() {
  const finish = useFirstRunStore((state) => state.finish)
  const autoEnabledProviders = useFirstRunStore((state) => state.autoEnabledProviders)
  const recordAutoEnabled = useFirstRunStore((state) => state.recordAutoEnabled)
  const providerModels = useProviderStore((state) => state.providerModels)
  const providersLoading = useProviderStore((state) => state.isLoading)
  const enabledModels = usePreferencesStore((state) => state.settings.enabledModels)
  const setEnabledModels = usePreferencesStore((state) => state.setEnabledModels)

  const modelReady = hasRunnableEnabledModel(providerModels, enabledModels)
  const autoEnable = (() => {
    if (providersLoading || modelReady) return null
    const provider = preferredConnectedProvider(providerModels)
    if (!provider || autoEnabledProviders.includes(provider.provider)) return null
    const model = recommendedModel(provider)
    return model ? { provider: provider.provider, modelId: model.id } : null
  })()

  /** Providers this screen already tried to enable a model for, so a write runs once at a time. */
  const attempted = useRef(new Set<string>())

  // Enabling a model writes the person's settings, an outside system. A provider counts as done
  // only once the write succeeded; a failed write is tried again the next time the screen shows.
  useEffect(() => {
    if (!autoEnable || attempted.current.has(autoEnable.provider)) return
    attempted.current.add(autoEnable.provider)
    setEnabledModels([...enabledModels, autoEnable.modelId])
      .then(() => recordAutoEnabled(autoEnable.provider))
      .catch((error: unknown) => {
        logger.warn('Failed to enable the first-run model', { error: String(error) })
      })
  }, [autoEnable, enabledModels, recordAutoEnabled, setEnabledModels])

  return {
    providerConnected: connectedProviders(providerModels).length > 0,
    modelReady,
    model: runnableEnabledModel(providerModels, enabledModels),
    hide: finish,
  }
}
