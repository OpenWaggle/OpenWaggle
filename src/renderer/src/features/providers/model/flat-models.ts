import { SupportedModelId } from '@shared/types/brand'
import type { ProviderInfo } from '@shared/types/llm'
import type { Settings } from '@shared/types/settings'
import type { ResolvedProviderRestriction } from '@shared/utils/provider-restriction'
import { formatContextWindow } from '@/shared/lib/format-tokens'
import type { FlatModel } from '../components/ModelSelector/types'

/**
 * enabledModels contains canonical Pi refs: "provider/modelId".
 * The composer only shows curated models that Pi currently reports as runnable.
 */
function toFlatModel(group: ProviderInfo, model: ProviderInfo['models'][number]) {
  const modelRef = model.id.trim()
  if (!modelRef || !model.available) return null

  return {
    id: SupportedModelId(modelRef),
    modelId: model.modelId,
    name: model.name.trim() || model.modelId,
    provider: group.provider,
    providerName: group.displayName,
    ...(model.contextWindow
      ? { contextWindowLabel: formatContextWindow(model.contextWindow) }
      : {}),
    ...(model.virtual ? { virtual: true } : {}),
  } satisfies FlatModel
}

function buildAvailableModelLookup(providerModels: readonly ProviderInfo[]) {
  const modelLookup = new Map<string, FlatModel>()

  for (const group of providerModels) {
    for (const model of group.models) {
      const flatModel = toFlatModel(group, model)
      if (flatModel) modelLookup.set(flatModel.id, flatModel)
    }
  }

  return modelLookup
}

function readEnabledModel(
  modelKey: string,
  modelLookup: ReadonlyMap<string, FlatModel>,
  seen: Set<string>,
) {
  const modelRef = modelKey.trim()
  if (seen.has(modelRef)) return null

  seen.add(modelRef)
  return modelLookup.get(modelRef) ?? null
}

function sortModelsByProvider(models: FlatModel[]) {
  return models.slice().sort((a, b) => {
    if (a.provider !== b.provider) return a.provider.localeCompare(b.provider)
    return 0
  })
}

export function buildFlatModels(
  providerModels: readonly ProviderInfo[],
  settings: Settings,
  providerRestriction: ResolvedProviderRestriction | null,
) {
  if (settings.enabledModels.length === 0) return []

  const modelLookup = buildAvailableModelLookup(providerModels)
  const models: FlatModel[] = []
  const seen = new Set<string>()

  for (const key of settings.enabledModels) {
    const model = readEnabledModel(key, modelLookup, seen)
    // A provider restriction only removes: the project offers its enabled models of allowed
    // providers, and never edits the app-wide enabled list (CONTEXT.md, "Provider restriction").
    if (model && (!providerRestriction || providerRestriction.allows(model.provider))) {
      models.push(model)
    }
  }

  return sortModelsByProvider(models)
}
