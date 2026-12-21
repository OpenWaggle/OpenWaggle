import { useSelectableModels } from '@/features/providers/hooks'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useComposerProjectPath } from './useComposerProjectPath'

/**
 * The models the Waggle dock offers: what the Model Picker offers the composer's project (a Chat
 * lists every provider, a project its restriction's), without the virtual Auto model, which picks
 * a physical model per request and so cannot be an Attempt (ADR 0071).
 */
export function useDockModels() {
  const savedSettings = usePreferencesStore((state) => state.settings)
  const providerModels = useProviderStore((state) => state.providerModels)
  const chat = useComposerProjectPath() === null
  const settings = chat ? { ...savedSettings, projectPath: null } : savedSettings
  const models = useSelectableModels(settings, providerModels)
  return { settings, providerModels, models }
}
