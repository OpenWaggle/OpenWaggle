import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings'
import type { FirstRunRule } from '../lib/first-run-host'
import { providersWithoutModels, shownDefaultModel } from '../lib/first-run-models-page'

/**
 * What the first-run dialog knows about providers and models (docs/specs/first-run-onboarding.md):
 * the connected providers, whether each has an enabled model, and the model new Sessions start on.
 * `settling` holds while the window's first catalog read lasts, so the dialog opens on the page
 * that is really the first one left.
 */
export function useFirstRunModel(rule: FirstRunRule) {
  const providerModels = useProviderStore((state) => state.providerModels)
  // The store starts unloaded and not loading, so a dialog opened before the first catalog read
  // counts as loading until that read ends, failed or not.
  const providersLoading = useProviderStore((state) => state.isLoading || !state.catalogHydrated)
  const enabledModels = usePreferencesStore((state) => state.settings.enabledModels)
  const selectedModel = usePreferencesStore((state) => state.settings.selectedModel)

  const modelReady = rule.hasRunnableEnabledModel(providerModels, enabledModels)
  const defaultModel = shownDefaultModel(rule, providerModels, enabledModels, selectedModel)
  return {
    providers: providerModels,
    providersLoading: providersLoading && providerModels.length === 0,
    connected: rule.preferredConnectedProviders(providerModels),
    providerConnected: rule.connectedProviders(providerModels).length > 0,
    modelReady,
    /** Every connected provider has an enabled model, and one of them can run. */
    modelsDone:
      modelReady && providersWithoutModels(rule, providerModels, enabledModels).length === 0,
    /** The first connected provider still without an enabled model, for the footer's reason. */
    providerWithoutModels: providersWithoutModels(rule, providerModels, enabledModels)[0] ?? null,
    enabledModels,
    selectedModel,
    defaultModel,
    settling: providersLoading,
    /** The first run's model rule, from the first load (FIRST_RUN_HOST). */
    rule,
  }
}
