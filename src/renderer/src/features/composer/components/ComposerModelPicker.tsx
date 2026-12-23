import type { ProviderInfo, SupportedModelId } from '@shared/types/llm'
import { useChatStore } from '@/features/chat/state'
import { ModelSelector } from '@/features/providers/components'
import { useProviderStore } from '@/features/providers/state'
import { usePreferencesStore } from '@/features/settings/state'
import { useCatalogRereadOnFocus } from '../hooks/useCatalogRereadOnFocus'
import { useComposerModel } from '../hooks/useComposerModel'
import { useComposerProjectPath } from '../hooks/useComposerProjectPath'
import { useRoutedModelName } from '../hooks/useRoutedModelName'
import { useSessionSettingsLock } from '../hooks/useSessionSettingsLock'
import { useWaggleModeChoices } from '../hooks/useWaggleModeChoices'

/**
 * A Session's model the picker does not offer, such as a continued `pi` CLI Session's model the
 * user never enabled: its catalog name, or its ref when the catalog lacks it.
 */
function catalogModelName(
  providerModels: readonly ProviderInfo[],
  model: SupportedModelId | undefined,
) {
  if (!model) return undefined
  for (const group of providerModels) {
    const found = group.models.find((candidate) => candidate.id === model)
    if (found) return found.name
  }
  return model
}

export function ComposerModelPicker() {
  const savedSettings = usePreferencesStore((s) => s.settings)
  // A Chat lists every provider: the saved project, which the chat route clears for a Chat in the
  // background, can still name the project the person left with its restriction (ADR 0076).
  const chat = useComposerProjectPath() === null
  const settings = chat ? { ...savedSettings, projectPath: null } : savedSettings
  const setDraftSelectedModel = useChatStore((s) => s.setDraftSelectedModel)
  const setSessionModel = useChatStore((s) => s.setSessionModel)
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const providerModels = useProviderStore((s) => s.providerModels)
  const composerModel = useComposerModel()
  useCatalogRereadOnFocus(composerModel.model)
  // Also locked while a draft's first message creates its Session.
  const settingsLock = useSessionSettingsLock(activeSessionId)

  const waggle = useWaggleModeChoices()

  function selectModel(model: SupportedModelId) {
    // A model is a plain Session, so picking one leaves Waggle.
    waggle.leaveWaggle()
    if (activeSessionId) {
      // A Session pick belongs to that Session and is stored through the Session Host, which
      // refuses it while a Run is starting, active, or finishing. The picker is locked for that
      // time; a refused write still rolls back with a toast.
      void setSessionModel(activeSessionId, model)
      return
    }
    // A pick is the upcoming Session's alone: it never writes the app-wide or a project default,
    // which only Settings > Connections > Default model sets (ADR 0074).
    setDraftSelectedModel(model, settings.projectPath)
  }

  const fallbackLabel = composerModel.isSessionModel
    ? catalogModelName(providerModels, composerModel.model)
    : undefined
  const selectorExtras = {
    ...waggle.selectorProps,
    ...(fallbackLabel === undefined ? {} : { fallbackLabel }),
    ...(settingsLock.reason === null ? {} : { title: settingsLock.reason }),
  }
  return (
    <>
      <ModelSelector
        className="min-w-0"
        value={composerModel.model}
        onChange={selectModel}
        settings={settings}
        providerModels={providerModels}
        disabled={settingsLock.locked}
        {...selectorExtras}
      />
      <RoutedModelLabel />
    </>
  )
}

/** Under a virtual model, the physical model it sent the latest request to (`Auto → GPT-6 Luna`). */
function RoutedModelLabel() {
  const { selectedName, routedName } = useRoutedModelName()
  if (!routedName) return null
  return (
    <span
      className="max-w-40 truncate text-xs text-text-tertiary @max-xl/composer-toolbar:hidden"
      title={`${selectedName} sent the latest request to ${routedName}`}
    >
      → {routedName}
    </span>
  )
}
