import { useEffect, useRef, useState } from 'react'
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
 * The model the first-run dialog's first page waits for (docs/specs/first-run-onboarding.md). A
 * connected provider with no runnable enabled model gets its recommended model enabled, once per
 * provider. `settling` holds while the catalog loads or that write is pending, so the dialog opens
 * on the page that is really the first one left; a failed write ends it, and is tried again the
 * next time the dialog opens.
 */
export function useFirstRunModel() {
  const autoEnabledProviders = useFirstRunStore((state) => state.autoEnabledProviders)
  const recordAutoEnabled = useFirstRunStore((state) => state.recordAutoEnabled)
  const providerModels = useProviderStore((state) => state.providerModels)
  // The store starts unloaded and not loading, so a dialog opened before the first catalog read
  // counts as loading until that read ends, failed or not.
  const providersLoading = useProviderStore((state) => state.isLoading || !state.catalogHydrated)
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

  /** Providers this dialog already tried to enable a model for, so a write runs once at a time. */
  const attempted = useRef(new Set<string>())
  /** A failed write settles the page too: the dialog says no model is enabled. */
  const [failedProvider, setFailedProvider] = useState<string | null>(null)

  // Enabling a model writes the person's settings, an outside system. A provider counts as done
  // only once the write succeeded; a failed write is tried again the next time the dialog opens.
  useEffect(() => {
    if (!autoEnable || attempted.current.has(autoEnable.provider)) return
    attempted.current.add(autoEnable.provider)
    setEnabledModels([...enabledModels, autoEnable.modelId])
      .then(() => recordAutoEnabled(autoEnable.provider))
      .catch((error: unknown) => {
        logger.warn('Failed to enable the first-run model', { error: String(error) })
        setFailedProvider(autoEnable.provider)
      })
  }, [autoEnable, enabledModels, recordAutoEnabled, setEnabledModels])

  return {
    providers: providerModels,
    providersLoading: providersLoading && providerModels.length === 0,
    providerConnected: connectedProviders(providerModels).length > 0,
    modelReady,
    model: runnableEnabledModel(providerModels, enabledModels),
    settling: providersLoading || (autoEnable !== null && autoEnable.provider !== failedProvider),
  }
}
