import { SupportedModelId } from '@shared/types/brand'
import { projectDefaultModel } from '@/features/providers/state/project-model-selection'
import { useProviderStore } from '@/features/providers/state/provider-store'
import { usePreferencesStore } from '@/features/settings/state'

/**
 * The model a new Session in the open project starts on when its draft names none: the same
 * deliberate default the Session Host resolves (ADR 0073). Shown only; never written back.
 */
export function useNewSessionDefaultModel() {
  const projectPath = usePreferencesStore((state) => state.settings.projectPath)
  const selectedModel = usePreferencesStore((state) => state.settings.selectedModel)
  const selectedModelsByProject = usePreferencesStore(
    (state) => state.settings.selectedModelsByProject,
  )
  const enabledModels = usePreferencesStore((state) => state.settings.enabledModels)
  const providerRestrictions = usePreferencesStore((state) => state.settings.providerRestrictions)
  const providerRestrictionsByPath = usePreferencesStore(
    (state) => state.settings.providerRestrictionsByPath,
  )
  const projectPathAliases = usePreferencesStore((state) => state.settings.projectPathAliases)
  const providerModels = useProviderStore((state) => state.providerModels)
  const projectProviderOverride = useProviderStore((state) => state.projectProviderOverride)
  const sharedDefaultModel = useProviderStore((state) => state.projectSharedDefaultModel)
  const resolution = projectDefaultModel({
    providerModels,
    settings: {
      selectedModel,
      selectedModelsByProject,
      enabledModels,
      providerRestrictions,
      providerRestrictionsByPath,
      projectPathAliases,
    },
    projectPath,
    ...(projectProviderOverride === undefined ? {} : { projectProviderOverride }),
    ...(sharedDefaultModel === undefined ? {} : { sharedDefaultModel }),
  })
  return SupportedModelId(resolution.modelId)
}
