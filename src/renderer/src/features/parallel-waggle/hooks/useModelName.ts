import type { SupportedModelId } from '@shared/types/brand'
import { useProviderStore } from '@/features/providers/state'
import { modelName } from '../lib/parallel-waggle-groups'

/** A model's name as the catalog gives it, else one made from its reference. */
export function useModelName() {
  const providerModels = useProviderStore((state) => state.providerModels)
  return (model: SupportedModelId) => modelName(providerModels, model)
}
