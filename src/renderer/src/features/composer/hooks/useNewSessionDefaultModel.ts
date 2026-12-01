import { SupportedModelId } from '@shared/types/brand'
import { projectDefaultModel, useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'

/**
 * The model a new Session in the open project starts on when its draft names none: the same
 * deliberate default the Session Host resolves (ADR 0074). Shown only; never written back.
 *
 * Only `useComposerModel` reads it, so it shares that hook's chunk in the renderer's initial
 * graph. One selector resolves the model id: a settings change re-renders only when it changes.
 */
export function useNewSessionDefaultModel() {
  const providerModels = useProviderStore((state) => state.providerModels)
  const projectProviderOverride = useProviderStore((state) => state.projectProviderOverride)
  const sharedDefaultModel = useProviderStore((state) => state.projectSharedDefaultModel)
  return usePreferencesStore(({ settings }) =>
    SupportedModelId(
      projectDefaultModel({
        providerModels,
        settings,
        projectPath: settings.projectPath,
        ...(projectProviderOverride === undefined ? {} : { projectProviderOverride }),
        ...(sharedDefaultModel === undefined ? {} : { sharedDefaultModel }),
      }).modelId,
    ),
  )
}
