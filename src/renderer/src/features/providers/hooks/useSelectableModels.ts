import type { ProviderInfo } from '@shared/types/llm'
import type { Settings } from '@shared/types/settings'
import { buildFlatModels } from '../model/flat-models'
import { resolveProjectProviderRestriction } from '../state/project-model-selection'
import { useProviderStore } from '../state/provider-store'

/**
 * The models the model picker offers the opened project: enabled, available, and of a provider the
 * project's restriction allows (ADR 0071). A virtual model (Auto) is left out unless
 * `includeVirtual`: it picks a physical model per request, so it cannot be an Attempt of a
 * Parallel Waggle or a Fusion model.
 */
export function useSelectableModels(
  settings: Settings,
  providerModels: readonly ProviderInfo[],
  options: { readonly includeVirtual?: boolean } = {},
) {
  const projectProviderOverride = useProviderStore((state) => state.projectProviderOverride)
  const restriction = resolveProjectProviderRestriction(settings, projectProviderOverride)
  const models = buildFlatModels(providerModels, settings, restriction)
  return options.includeVirtual === true ? models : models.filter((model) => !model.virtual)
}
