import { useSelectableModels } from '@/features/providers/hooks'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'

/**
 * The models a Fusion or an added Attempt can use: those the model picker offers the opened
 * project, with the virtual Auto model left out (it picks a physical model per request).
 */
export function useFusionModels() {
  const settings = usePreferencesStore((state) => state.settings)
  const providerModels = useProviderStore((state) => state.providerModels)
  const models = useSelectableModels(settings, providerModels)
  return { models, providerModels }
}
